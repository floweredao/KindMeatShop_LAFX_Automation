import { randomUUID } from "node:crypto"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { app, BrowserWindow, dialog, ipcMain } from "electron"
import { createAppStateStore } from "./app-state-store.ts"
import type {
  DesktopCompletionHistoryEntry,
  DesktopSettings,
  DesktopSnapshot,
  DesktopSourceConnection,
} from "./contracts.ts"
import {
  createTrustedIpcHandler,
  parseCompletionEntryId,
  parseDesktopValidationRequest,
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
import { openSplitLabelFolders, runWindowsPowerShell } from "./split-label-folders.ts"
import { applyWindowsStartupRegistration } from "./startup-registration.ts"
import {
  createDesktopHistoryGateway,
  createDesktopValidationDependencies,
  runDesktopValidation,
} from "./validation-adapter.ts"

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

async function snapshot(): Promise<DesktopSnapshot> {
  const settings = await readDesktopSettings(settingsPath())
  const state = await createAppStateStore(appStatePath()).read()
  return {
    completionHistory: state.completionHistory.map(
      (entry): DesktopCompletionHistoryEntry => ({
        ...entry,
        result: { ...entry.result, kind: "completed" },
      }),
    ),
    connection: { kind: "checking" },
    mappings: state.mappings,
    settings,
  }
}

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
  handle("kindmeat:open-split-label-folders", async (rawEntryId: unknown) => {
    const entryId = parseCompletionEntryId(rawEntryId)
    if (rawEntryId !== undefined && entryId === null) {
      return {
        kind: "unavailable",
        message: "완료 내역 번호를 확인할 수 없습니다. 목록을 다시 불러오세요.",
      }
    }
    const state = await createAppStateStore(appStatePath()).read()
    const entry =
      entryId === null
        ? state.completionHistory[0]
        : state.completionHistory.find((candidate) => candidate.id === entryId)
    if (entry === undefined) {
      return {
        kind: "unavailable",
        message: "선택한 완료 내역을 찾을 수 없습니다. 목록을 다시 확인하세요.",
      }
    }
    return openSplitLabelFolders(entry.result.outputPath ?? "", {
      platform: process.platform,
      runPowerShell: runWindowsPowerShell,
    })
  })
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
    return snapshot()
  })
  handle("kindmeat:accept-history-reviews", (rawDecisions: unknown) =>
    resolveDesktopHistoryReviews(desktopOperationGate, rawDecisions, async () => {
      if (provenanceLedger === null) return null
      const settings = await readDesktopSettings(settingsPath())
      const state = await createAppStateStore(appStatePath()).read()
      return {
        currentRoot: state.completionHistory[0]?.result.outputPath ?? null,
        historyGateway: createDesktopHistoryGateway(settings),
        ledger: provenanceLedger,
        mappingBindings: state.mappings,
        settings,
        stagingParentPath: app.getPath("userData"),
      }
    }),
  )
  handle("kindmeat:run-validation", async (rawRequest: unknown) => {
    const request = parseDesktopValidationRequest(rawRequest)
    if (request === null) {
      return {
        kind: "blocked",
        message: "검증 범위나 예외 파일 목록을 확인할 수 없습니다. 다시 선택하세요.",
        reason: "invalid_request",
      }
    }
    if (desktopOperationGate.running) {
      return {
        kind: "blocked",
        message: "다른 라벨 검증이 진행 중입니다. 완료된 뒤 다시 시도하세요.",
        reason: "validation_in_progress",
      }
    }
    if (provenanceLedger === null) {
      return {
        kind: "blocked",
        message: "이력 원장을 복구해야 합니다. 앱 데이터 폴더의 원장 백업을 확인하세요.",
        reason: provenanceRecoveryReason ?? "provenance_recovery_required",
      }
    }
    desktopOperationGate.running = true
    try {
      const settings = await readDesktopSettings(settingsPath())
      const store = createAppStateStore(appStatePath())
      const state = await store.read()
      const result = await runDesktopValidation(settings, request, {
        ...createDesktopValidationDependencies(settings),
        mappingBindings: state.mappings,
        provenance: {
          currentRoot: state.completionHistory[0]?.result.outputPath ?? null,
          ledger: provenanceLedger,
          stagingParentPath: app.getPath("userData"),
        },
      })
      if (result.kind !== "completed") return result
      const { archivedOutputs = [], ...persistedResult } = result
      try {
        if (archivedOutputs.length > 0) {
          await store.relocateCompletionOutputs(archivedOutputs)
        }
        const completionEntryId = randomUUID()
        await store.appendCompletion({
          archivedPath: persistedResult.archivedPath ?? null,
          completedAt: new Date().toISOString(),
          id: completionEntryId,
          mode: request.mode,
          result: persistedResult,
        })
        return { ...persistedResult, completionEntryId }
      } catch {
        return {
          ...persistedResult,
          historyPersistenceWarning:
            "라벨 수정은 완료했지만 완료 내역을 저장하지 못했습니다. 생성된 파일은 그대로 유지됩니다.",
        }
      }
    } finally {
      desktopOperationGate.running = false
    }
  })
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
