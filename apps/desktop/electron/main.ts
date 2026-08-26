import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { app, BrowserWindow, dialog, ipcMain } from "electron"
import type { DesktopSettings, DesktopSnapshot } from "./contracts.ts"
import { parseDesktopValidationRequest, parseMeatWatchSystemId } from "./ipc-contract.ts"
import { listDesktopLabelFiles } from "./label-list-adapter.ts"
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
import { createDesktopMeatWatchGateway, runDesktopValidation } from "./validation-adapter.ts"

const currentDirectory = path.dirname(fileURLToPath(import.meta.url))
const settingsFileName = "settings.json"
const localRendererUrl = pathToFileURL(path.join(currentDirectory, "../dist/index.html")).toString()
const developmentUrl = resolveDevelopmentRendererUrl(
  process.env.KINDMEAT_DESKTOP_DEV_URL,
  app.isPackaged,
)
let completedOutputPath: string | null = null
let validationRunning = false

function settingsPath() {
  return path.join(app.getPath("userData"), settingsFileName)
}

async function snapshot(): Promise<DesktopSnapshot> {
  const settings = await readDesktopSettings(settingsPath())
  return {
    connection: { kind: "checking" },
    settings,
  }
}

async function connection(rawMeatWatchSystemId: unknown) {
  const meatWatchSystemId = parseMeatWatchSystemId(rawMeatWatchSystemId)
  if (meatWatchSystemId === null) {
    throw new TypeError("Invalid MeatWatch system ID")
  }
  const settings = await readDesktopSettings(settingsPath())
  return createDesktopMeatWatchGateway({ ...settings, meatWatchSystemId }).checkConnection()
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

  function handle<Argument>(channel: string, handler: (argument: Argument) => unknown) {
    ipcMain.handle(channel, (event, argument: Argument) => {
      const frameUrl = event.senderFrame?.url
      if (
        frameUrl === undefined ||
        !isAllowedRendererNavigation(frameUrl, localRendererUrl, developmentUrl)
      ) {
        throw new Error("Rejected IPC request from an untrusted renderer")
      }
      return handler(argument)
    })
  }

  handle("kindmeat:get-snapshot", snapshot)
  handle("kindmeat:get-connection", connection)
  handle("kindmeat:list-label-files", async () => {
    const settings = await readDesktopSettings(settingsPath())
    return listDesktopLabelFiles(settings.labelFolder)
  })
  handle("kindmeat:open-split-label-folders", async () => {
    return openSplitLabelFolders(completedOutputPath ?? "", {
      platform: process.platform,
      runPowerShell: runWindowsPowerShell,
    })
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
    completedOutputPath = null
    applyWindowsStartupRegistration(
      process.platform,
      savedSettings.openAtLogin,
      app.setLoginItemSettings.bind(app),
    )
    return snapshot()
  })
  handle("kindmeat:run-validation", async (rawRequest: unknown) => {
    completedOutputPath = null
    const request = parseDesktopValidationRequest(rawRequest)
    if (request === null) {
      return {
        kind: "blocked",
        message: "검증 범위나 예외 파일 목록을 확인할 수 없습니다. 다시 선택하세요.",
        reason: "invalid_request",
      }
    }
    if (validationRunning) {
      return {
        kind: "blocked",
        message: "다른 라벨 검증이 진행 중입니다. 완료된 뒤 다시 시도하세요.",
        reason: "validation_in_progress",
      }
    }
    validationRunning = true
    try {
      const result = await runDesktopValidation(await readDesktopSettings(settingsPath()), request)
      completedOutputPath = result.kind === "completed" ? result.outputPath : null
      return result
    } finally {
      validationRunning = false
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

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit()
  }
})
