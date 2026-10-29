import { contextBridge, ipcRenderer } from "electron"
import type { DesktopValidationProgress, KindMeatDesktopApi } from "./contracts.ts"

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
  getLedgerLabelMap: () => ipcRenderer.invoke("kindmeat:get-ledger-label-map"),
  getProductLinkCandidates: (relativePath) =>
    ipcRenderer.invoke("kindmeat:get-product-link-candidates", relativePath),
  getSnapshot: () => ipcRenderer.invoke("kindmeat:get-snapshot"),
  getConnection: (meatWatchSystemId) =>
    ipcRenderer.invoke("kindmeat:get-connection", meatWatchSystemId),
  listLabelFiles: () => ipcRenderer.invoke("kindmeat:list-label-files"),
  listLabelBackups: () => ipcRenderer.invoke("kindmeat:list-label-backups"),
  restoreLabelBackup: (request) => ipcRenderer.invoke("kindmeat:restore-label-backup", request),
  listTemplateCandidates: () => ipcRenderer.invoke("kindmeat:list-template-candidates"),
  registerTemplateLabels: (request) =>
    ipcRenderer.invoke("kindmeat:register-template-labels", request),
  undoTemplateRegistration: () => ipcRenderer.invoke("kindmeat:undo-template-registration"),
  migrateWorkspace: (request) => ipcRenderer.invoke("kindmeat:migrate-workspace", request),
  openOutputFolder: (entryId) => ipcRenderer.invoke("kindmeat:open-output-folder", entryId),
  openSourceFile: (request) => ipcRenderer.invoke("kindmeat:open-source-file", request),
  saveExcludedLabels: (paths) => ipcRenderer.invoke("kindmeat:save-excluded-labels", paths),
  saveLabelException: (request) => ipcRenderer.invoke("kindmeat:save-label-exception", request),
  saveProductLink: (link) => ipcRenderer.invoke("kindmeat:save-product-link", link),
  removeProductLink: (relativePath) =>
    ipcRenderer.invoke("kindmeat:remove-product-link", relativePath),
  removeLegacyMapping: (label) => ipcRenderer.invoke("kindmeat:remove-legacy-mapping", label),
  openSplitLabelFolders: (entryId) =>
    ipcRenderer.invoke("kindmeat:open-split-label-folders", entryId),
  onValidationProgress: (listener) => {
    const forward = (_event: Electron.IpcRendererEvent, progress: DesktopValidationProgress) =>
      listener(progress)
    ipcRenderer.on("kindmeat:validation-progress", forward)
    return () => {
      ipcRenderer.removeListener("kindmeat:validation-progress", forward)
    }
  },
  runValidation: (request) => ipcRenderer.invoke("kindmeat:run-validation", request),
  saveProductMapping: (binding) => ipcRenderer.invoke("kindmeat:save-product-mapping", binding),
  saveSettings: (settings) => ipcRenderer.invoke("kindmeat:save-settings", settings),
}

contextBridge.exposeInMainWorld("kindMeatDesktop", desktopApi)
