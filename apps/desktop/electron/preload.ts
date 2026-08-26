import { contextBridge, ipcRenderer } from "electron"
import type { KindMeatDesktopApi } from "./contracts.ts"

const desktopApi: KindMeatDesktopApi = {
  chooseArchiveDirectory: () => ipcRenderer.invoke("kindmeat:choose-archive-directory"),
  chooseExcludedLabels: () => ipcRenderer.invoke("kindmeat:choose-excluded-labels"),
  chooseIndividualLabel: () => ipcRenderer.invoke("kindmeat:choose-individual-label"),
  chooseInventoryWorkbook: () => ipcRenderer.invoke("kindmeat:choose-inventory-workbook"),
  chooseLabelFolder: () => ipcRenderer.invoke("kindmeat:choose-label-folder"),
  chooseOutputDirectory: () => ipcRenderer.invoke("kindmeat:choose-output-directory"),
  getSnapshot: () => ipcRenderer.invoke("kindmeat:get-snapshot"),
  getConnection: (meatWatchSystemId) =>
    ipcRenderer.invoke("kindmeat:get-connection", meatWatchSystemId),
  listLabelFiles: () => ipcRenderer.invoke("kindmeat:list-label-files"),
  openSplitLabelFolders: () => ipcRenderer.invoke("kindmeat:open-split-label-folders"),
  runValidation: (request) => ipcRenderer.invoke("kindmeat:run-validation", request),
  saveSettings: (settings) => ipcRenderer.invoke("kindmeat:save-settings", settings),
}

contextBridge.exposeInMainWorld("kindMeatDesktop", desktopApi)
