import { contextBridge, ipcRenderer } from "electron"
import type { KindMeatDesktopApi } from "./contracts.ts"

const desktopApi: KindMeatDesktopApi = {
  acceptHistoryReviews: (decisions) =>
    ipcRenderer.invoke("kindmeat:accept-history-reviews", decisions),
  checkSourceConnection: (request) =>
    ipcRenderer.invoke("kindmeat:check-source-connection", request),
  clearCompletionHistory: () => ipcRenderer.invoke("kindmeat:clear-completion-history"),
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
  openSplitLabelFolders: (entryId) =>
    ipcRenderer.invoke("kindmeat:open-split-label-folders", entryId),
  runValidation: (request) => ipcRenderer.invoke("kindmeat:run-validation", request),
  saveProductMapping: (binding) => ipcRenderer.invoke("kindmeat:save-product-mapping", binding),
  saveSettings: (settings) => ipcRenderer.invoke("kindmeat:save-settings", settings),
}

contextBridge.exposeInMainWorld("kindMeatDesktop", desktopApi)
