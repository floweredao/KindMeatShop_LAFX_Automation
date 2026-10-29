import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron"
import { createAppStateStore } from "./app-state-store.ts"
import type { DesktopSettings, DesktopSourceConnection } from "./contracts.ts"
import {
  createDesktopHandlers,
  explicitBindings,
  provenanceWorkspaceMigration,
} from "./desktop-handlers.ts"
import {
  createTrustedIpcHandler,
  parseMeatWatchSystemId,
  parseProductMappingBinding,
  parseSourceConnectionRequest,
} from "./ipc-contract.ts"
import { listDesktopLabelFiles } from "./label-list-adapter.ts"
import {
  createLedgerCloser,
  openProvenanceLedger,
  type ProvenanceLedger,
  provenanceLedgerFileName,
} from "./provenance-ledger.ts"
import { resolveDesktopHistoryReviews } from "./provenance-validation-desktop.ts"
import {
  isAllowedRendererNavigation,
  isDevelopmentQaBridgeFileSafe,
  resolveDevelopmentQaBridgePath,
  resolveDevelopmentRendererUrl,
} from "./security-policy.ts"
import { type SettingsPathKey, settingsPathsAreApproved } from "./settings-path-approval.ts"
import {
  emptyDesktopSettings,
  readDesktopSettings,
  writeDesktopSettings,
} from "./settings-store.ts"
import { runWindowsPowerShell } from "./split-label-folders.ts"
import { applyWindowsStartupRegistration } from "./startup-registration.ts"
import { createDesktopHistoryGateway } from "./validation-adapter.ts"
import { resolveWorkspaceIdentity } from "./workspace-identity.ts"

const currentDirectory = path.dirname(fileURLToPath(import.meta.url))
const appStateFileName = "app-state.json"
const settingsFileName = "settings.json"
const localRendererUrl = pathToFileURL(path.join(currentDirectory, "../dist/index.html")).toString()
const developmentUrl = resolveDevelopmentRendererUrl(
  process.env["KINDMEAT_DESKTOP_DEV_URL"],
  app.isPackaged,
)
const desktopOperationGate = { running: false }
let closeProvenanceLedger: (() => void) | null = null
let provenanceLedger: ProvenanceLedger | null = null
let provenanceRecoveryReason: string | null = null

function appStatePath() {
  return path.join(app.getPath("userData"), appStateFileName)
}

function settingsPath() {
  return path.join(app.getPath("userData"), settingsFileName)
}

async function openDesktopProvenanceLedger(): Promise<void> {
  const opened = await openProvenanceLedger({
    databasePath: path.join(app.getPath("userData"), provenanceLedgerFileName),
  })
  if (opened.kind === "ready") {
    provenanceLedger = opened.ledger
    closeProvenanceLedger = createLedgerCloser(opened.ledger)
    provenanceRecoveryReason = null
    return
  }
  provenanceLedger = null
  provenanceRecoveryReason = opened.reason
}

function desktopHandlers() {
  return createDesktopHandlers({
    appStatePath: appStatePath(),
    gate: desktopOperationGate,
    ledger: () => provenanceLedger,
    ledgerRecoveryReason: () => provenanceRecoveryReason,
    managedDataDirectory: path.join(app.getPath("userData"), "label-data"),
    openPath: (target) => shell.openPath(target),
    platform: process.platform,
    runPowerShell: runWindowsPowerShell,
    settingsPath: settingsPath(),
    stagingParentPath: app.getPath("userData"),
    workspaceMigration: provenanceWorkspaceMigration,
  })
}

const snapshot = () => desktopHandlers().snapshot()

async function connection(rawMeatWatchSystemId: unknown) {
  const meatWatchSystemId = parseMeatWatchSystemId(rawMeatWatchSystemId)
  if (meatWatchSystemId === null) {
    throw new TypeError("Invalid MeatWatch system ID")
  }
  const result = await sourceConnection({ source: "meatwatch_import", systemId: meatWatchSystemId })
  return result.kind === "ready"
    ? { kind: "connected" as const }
    : {
        kind: "blocked" as const,
        reason: result.kind === "unavailable" ? result.reason : ("contract_unverified" as const),
      }
}

async function sourceConnection(rawRequest: unknown): Promise<DesktopSourceConnection> {
  const request = parseSourceConnectionRequest(rawRequest)
  if (request === null) {
    throw new TypeError("Invalid source connection request")
  }
  if (request.source === "mtrace_domestic") {
    const settings = await readDesktopSettings(settingsPath())
    const gateway = createDesktopHistoryGateway({
      ...settings,
      mtraceServiceKey: request.serviceKey,
    })
    const readiness = await gateway.checkConnections(["mtrace_domestic"])
    return readiness.ok
      ? { kind: "ready", source: request.source }
      : {
          kind: "unavailable",
          reason: readiness.failures[0]?.reason ?? "contract_unverified",
          source: request.source,
        }
  }
  const settings = await readDesktopSettings(settingsPath())
  const gateway = createDesktopHistoryGateway({ ...settings, meatWatchSystemId: request.systemId })
  const readiness = await gateway.checkConnections(["meatwatch_import"])
  return readiness.ok
    ? { kind: "ready", source: request.source }
    : {
        kind: "unavailable",
        reason: readiness.failures[0]?.reason ?? "contract_unverified",
        source: request.source,
      }
}

async function choosePath(properties: NonNullable<Electron.OpenDialogOptions["properties"]>) {
  const result = await dialog.showOpenDialog({ properties })
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

function registerHandlers() {
  const approvedSettingsPaths = new Map<SettingsPathKey, string>()
  async function chooseSettingsPath(
    key: SettingsPathKey,
    properties: NonNullable<Electron.OpenDialogOptions["properties"]>,
  ) {
    const selectedPath = await choosePath(properties)
    if (selectedPath !== null) {
      if (key === "labelFolder") {
        const current = await readDesktopSettings(settingsPath())
        if (
          current.labelFolder.trim() !== "" &&
          path.resolve(current.labelFolder) !== path.resolve(selectedPath)
        ) {
          const choice = await dialog.showMessageBox({
            type: "question",
            title: "라벨 폴더 변경",
            message: "매장에서 사용할 라벨 폴더를 변경할까요?",
            detail: `현재: ${current.labelFolder}\n변경: ${selectedPath}\n현재 폴더의 파일은 이동하거나 삭제하지 않습니다. 앞으로 선택한 폴더의 라벨을 수정합니다.`,
            buttons: ["취소", "라벨 폴더 변경"],
            defaultId: 0,
            cancelId: 0,
          })
          if (choice.response !== 1) return null
        }
      }
      approvedSettingsPaths.set(key, selectedPath)
    }
    return selectedPath
  }

  const handle = createTrustedIpcHandler(ipcMain, localRendererUrl, developmentUrl)

  handle("kindmeat:get-snapshot", snapshot)
  handle("kindmeat:get-connection", connection)
  handle("kindmeat:check-source-connection", sourceConnection)
  handle("kindmeat:list-label-files", async () => {
    const settings = await readDesktopSettings(settingsPath())
    return listDesktopLabelFiles(settings.labelFolder)
  })
  const workflows = desktopHandlers()
  handle("kindmeat:list-label-backups", workflows.listLabelBackups)
  handle("kindmeat:restore-label-backup", workflows.restoreLabelBackup)
  handle("kindmeat:list-template-candidates", workflows.listTemplateCandidates)
  handle("kindmeat:register-template-labels", workflows.registerTemplateLabels)
  handle("kindmeat:undo-template-registration", workflows.undoTemplateRegistration)
  handle("kindmeat:open-split-label-folders", workflows.openSplitLabelFolders)
  handle("kindmeat:open-output-folder", workflows.openOutputFolder)
  handle("kindmeat:save-excluded-labels", workflows.saveExcludedLabels)
  handle("kindmeat:save-label-exception", workflows.saveLabelException)
  handle("kindmeat:get-ledger-label-map", workflows.getLedgerLabelMap)
  handle("kindmeat:open-source-file", workflows.openSourceFile)
  handle("kindmeat:save-product-link", workflows.saveProductLink)
  handle("kindmeat:get-product-link-candidates", workflows.getProductLinkCandidates)
  handle("kindmeat:remove-product-link", workflows.removeProductLink)
  handle("kindmeat:remove-legacy-mapping", workflows.removeLegacyMapping)
  handle("kindmeat:migrate-workspace", workflows.migrateWorkspace)
  handle("kindmeat:save-product-mapping", async (rawBinding: unknown) => {
    const binding = parseProductMappingBinding(rawBinding)
    if (binding === null) throw new TypeError("Invalid product mapping binding")
    await createAppStateStore(appStatePath()).upsertMapping(binding)
    return snapshot()
  })
  handle("kindmeat:clear-completion-history", async () => {
    if (desktopOperationGate.running) {
      throw new Error("Validation is in progress")
    }
    await createAppStateStore(appStatePath()).clearCompletionHistory()
    return snapshot()
  })
  handle("kindmeat:choose-archive-directory", () =>
    chooseSettingsPath("archiveDirectory", ["openDirectory", "createDirectory"]),
  )
  handle("kindmeat:choose-label-folder", () => chooseSettingsPath("labelFolder", ["openDirectory"]))
  handle("kindmeat:choose-output-directory", () =>
    chooseSettingsPath("outputDirectory", ["openDirectory", "createDirectory"]),
  )
  handle("kindmeat:choose-inventory-workbook", async () => {
    const result = await dialog.showOpenDialog({
      filters: [{ extensions: ["xlsx"], name: "Excel 통합 문서" }],
      properties: ["openFile"],
    })
    const selectedPath = result.canceled ? null : (result.filePaths[0] ?? null)
    if (selectedPath !== null) {
      approvedSettingsPaths.set("inventoryWorkbook", selectedPath)
    }
    return selectedPath
  })
  handle("kindmeat:choose-individual-label", async () => {
    const result = await dialog.showOpenDialog({
      filters: [{ extensions: ["lafx"], name: "Label Artist-II 라벨" }],
      properties: ["openFile"],
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  handle("kindmeat:choose-excluded-labels", async () => {
    const settings = await readDesktopSettings(settingsPath())
    const labelList = await listDesktopLabelFiles(settings.labelFolder)
    if (labelList.kind !== "loaded") {
      return []
    }
    const result = await dialog.showOpenDialog({
      defaultPath: settings.labelFolder,
      filters: [{ extensions: ["lafx"], name: "Label Artist-II 라벨" }],
      properties: ["openFile", "multiSelections"],
    })
    if (result.canceled) {
      return []
    }
    const pathKey = (value: string) => {
      const normalized = path.normalize(path.resolve(value))
      return process.platform === "win32" ? normalized.toLocaleLowerCase("en-US") : normalized
    }
    const allowedRelativePaths = new Map(
      labelList.relativePaths.map((relativePath) => [
        pathKey(path.join(settings.labelFolder, ...relativePath.split("/"))),
        relativePath,
      ]),
    )
    return [
      ...new Set(
        result.filePaths.flatMap((selectedPath) => {
          const relativePath = allowedRelativePaths.get(pathKey(selectedPath))
          return relativePath === undefined ? [] : [relativePath]
        }),
      ),
    ]
  })
  handle("kindmeat:save-settings", async (settings: DesktopSettings) => {
    if (desktopOperationGate.running) {
      throw new Error("라벨 작업이 진행 중입니다. 완료된 뒤 설정을 저장하세요.")
    }
    desktopOperationGate.running = true
    try {
      const currentSettings = await readDesktopSettings(settingsPath()).catch(
        () => emptyDesktopSettings,
      )
      if (!settingsPathsAreApproved(currentSettings, settings, approvedSettingsPaths)) {
        throw new Error("Rejected settings paths that were not selected by the main process")
      }
      const savedSettings = await writeDesktopSettings(settingsPath(), settings)
      approvedSettingsPaths.clear()
      applyWindowsStartupRegistration(
        process.platform,
        savedSettings.openAtLogin,
        app.setLoginItemSettings.bind(app),
      )
      return await snapshot()
    } finally {
      desktopOperationGate.running = false
    }
  })
  handle("kindmeat:accept-history-reviews", (rawDecisions: unknown) =>
    resolveDesktopHistoryReviews(desktopOperationGate, rawDecisions, async () => {
      if (provenanceLedger === null) return null
      const settings = await readDesktopSettings(settingsPath())
      const state = await createAppStateStore(appStatePath()).read()
      const workspace = await resolveWorkspaceIdentity(settings.labelFolder, provenanceLedger)
      if (workspace === null) return null
      return {
        currentRoot: null,
        historyGateway: createDesktopHistoryGateway(settings),
        ledger: provenanceLedger,
        mappingBindings: explicitBindings(state, workspace.workspaceId),
        settings,
        stagingParentPath: app.getPath("userData"),
      }
    }),
  )
  handle("kindmeat:run-validation", (request, event) =>
    workflows.runValidation(request, (progress) => {
      if (!event.sender.isDestroyed()) event.sender.send("kindmeat:validation-progress", progress)
    }),
  )
}

async function loadDevelopmentQaBridge(): Promise<void> {
  const bridgePath = resolveDevelopmentQaBridgePath(
    process.env["KINDMEAT_DESKTOP_QA_BRIDGE"],
    app.isPackaged,
    process.cwd(),
  )
  if (bridgePath !== null) {
    if (!(await isDevelopmentQaBridgeFileSafe(bridgePath, process.cwd()))) {
      throw new Error("Development QA bridge path is unsafe")
    }
    await import(pathToFileURL(bridgePath).toString())
  }
}

async function createWindow() {
  const localRendererPath = path.join(currentDirectory, "../dist/index.html")
  const window = new BrowserWindow({
    autoHideMenuBar: true,
    backgroundColor: "#FFFFFF",
    height: 800,
    minHeight: 680,
    minWidth: 375,
    show: false,
    useContentSize: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(currentDirectory, "preload.cjs"),
      sandbox: true,
    },
    width: 1280,
  })

  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
  const guardNavigation = (event: Electron.Event, targetUrl: string) => {
    if (!isAllowedRendererNavigation(targetUrl, localRendererUrl, developmentUrl)) {
      event.preventDefault()
    }
  }
  window.webContents.on("will-navigate", guardNavigation)
  window.webContents.on("will-redirect", guardNavigation)
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false)
  })
  window.once("ready-to-show", () => window.show())

  if (developmentUrl === null) {
    await window.loadFile(localRendererPath)
  } else {
    await window.loadURL(developmentUrl)
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.whenReady().then(async () => {
    await openDesktopProvenanceLedger()
    registerHandlers()
    await loadDevelopmentQaBridge()
    await createWindow()
    app.on("activate", async () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        await createWindow()
      }
    })
  })
}

function closeDesktopProvenanceLedger(): void {
  closeProvenanceLedger?.()
  closeProvenanceLedger = null
  provenanceLedger = null
}

app.on("before-quit", closeDesktopProvenanceLedger)
app.on("will-quit", closeDesktopProvenanceLedger)

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit()
  }
})
