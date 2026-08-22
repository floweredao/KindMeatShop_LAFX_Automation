import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { app, BrowserWindow, dialog, ipcMain } from "electron"
import type { DesktopSettings, DesktopSnapshot } from "./contracts.ts"
import { parseDesktopValidationRequest } from "./ipc-contract.ts"
import { listDesktopLabelFiles } from "./label-list-adapter.ts"
import {
  isAllowedRendererNavigation,
  isDevelopmentQaBridgeFileSafe,
  resolveDevelopmentQaBridgePath,
  resolveDevelopmentRendererUrl,
} from "./security-policy.ts"
import { readDesktopSettings, writeDesktopSettings } from "./settings-store.ts"
import { openSplitLabelFolders, runWindowsPowerShell } from "./split-label-folders.ts"
import { applyWindowsStartupRegistration } from "./startup-registration.ts"
import { createDesktopMeatWatchGateway, runDesktopValidation } from "./validation-adapter.ts"

const currentDirectory = path.dirname(fileURLToPath(import.meta.url))
const settingsFileName = "settings.json"

function settingsPath() {
  return path.join(app.getPath("userData"), settingsFileName)
}

async function snapshot(): Promise<DesktopSnapshot> {
  const settings = await readDesktopSettings(settingsPath())
  return {
    connection: await createDesktopMeatWatchGateway(settings).checkConnection(),
    settings,
  }
}

async function choosePath(properties: NonNullable<Electron.OpenDialogOptions["properties"]>) {
  const result = await dialog.showOpenDialog({ properties })
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

function registerHandlers() {
  ipcMain.handle("kindmeat:get-snapshot", snapshot)
  ipcMain.handle("kindmeat:list-label-files", async () => {
    const settings = await readDesktopSettings(settingsPath())
    return listDesktopLabelFiles(settings.labelFolder)
  })
  ipcMain.handle("kindmeat:open-split-label-folders", async () => {
    const settings = await readDesktopSettings(settingsPath())
    return openSplitLabelFolders(settings.labelFolder, {
      platform: process.platform,
      runPowerShell: runWindowsPowerShell,
    })
  })
  ipcMain.handle("kindmeat:choose-archive-directory", () =>
    choosePath(["openDirectory", "createDirectory"]),
  )
  ipcMain.handle("kindmeat:choose-label-folder", () => choosePath(["openDirectory"]))
  ipcMain.handle("kindmeat:choose-output-directory", () =>
    choosePath(["openDirectory", "createDirectory"]),
  )
  ipcMain.handle("kindmeat:choose-inventory-workbook", async () => {
    const result = await dialog.showOpenDialog({
      filters: [{ extensions: ["xlsx"], name: "Excel 통합 문서" }],
      properties: ["openFile"],
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle("kindmeat:choose-individual-label", async () => {
    const result = await dialog.showOpenDialog({
      filters: [{ extensions: ["lafx"], name: "Label Artist-II 라벨" }],
      properties: ["openFile"],
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle("kindmeat:save-settings", async (_event, settings: DesktopSettings) => {
    const savedSettings = await writeDesktopSettings(settingsPath(), settings)
    applyWindowsStartupRegistration(
      process.platform,
      savedSettings.openAtLogin,
      app.setLoginItemSettings.bind(app),
    )
    return snapshot()
  })
  ipcMain.handle("kindmeat:run-validation", async (_event, rawRequest: unknown) => {
    const request = parseDesktopValidationRequest(rawRequest)
    if (request === null) {
      return {
        kind: "blocked",
        message: "검증 범위나 예외 파일 목록을 확인할 수 없습니다. 다시 선택하세요.",
        reason: "invalid_request",
      }
    }
    return runDesktopValidation(await readDesktopSettings(settingsPath()), request)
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
  const localRendererUrl = pathToFileURL(localRendererPath).toString()
  const developmentUrl = resolveDevelopmentRendererUrl(
    process.env.KINDMEAT_DESKTOP_DEV_URL,
    app.isPackaged,
  )
  const window = new BrowserWindow({
    autoHideMenuBar: true,
    backgroundColor: "#F7F1E8",
    height: 800,
    minHeight: 680,
    minWidth: 960,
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

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit()
  }
})
