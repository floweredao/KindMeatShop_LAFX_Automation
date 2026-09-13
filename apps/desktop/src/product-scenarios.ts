import type {
  DesktopSettings,
  DesktopSnapshot,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"

export const emptySettings: DesktopSettings = {
  archiveDirectory: "",
  inventoryWorkbook: "",
  labelFolder: "",
  meatWatchSystemId: "",
  mtraceServiceKey: "",
  openAtLogin: false,
  outputDirectory: "",
}

export const browserSnapshot: DesktopSnapshot = {
  connection: { kind: "blocked", reason: "unconfigured" },
  settings: emptySettings,
}

export const noticeScenarioSnapshot: DesktopSnapshot = {
  connection: { kind: "connected" },
  settings: {
    archiveDirectory: "C:\\KindMeat\\Archive",
    inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
    labelFolder: "C:\\KindMeat\\Labels",
    meatWatchSystemId: "demo2000",
    mtraceServiceKey: "demo-mtrace-key",
    openAtLogin: true,
    outputDirectory: "C:\\KindMeat\\Output",
  },
}

export const noticeScenarioResult: DesktopValidationResult = {
  archivedCount: 1,
  completionEntryId: "11111111-1111-4111-8111-111111111111",
  splitFoldersAvailable: true,
  historySources: [
    { relativePath: "돼지고기/수입삼겹살500g(구이용).lafx", source: "xlsx" },
    { relativePath: "돼지고기/가브리살500g(구이용).lafx", source: "embedded" },
    { relativePath: "냉장/한우등심500g.lafx", source: "embedded" },
  ],
  editedCount: 3,
  failedFiles: [{ reason: "editable_fields_not_unique", relativePath: "돼지고기/항정살500g.lafx" }],
  kind: "completed",
  modifiedFiles: [
    "돼지고기/수입삼겹살500g(구이용).lafx",
    "돼지고기/가브리살500g(구이용).lafx",
    "냉장/한우등심500g.lafx",
  ],
  outputPath: "C:\\KindMeat\\Output\\이력번호(라벨지)_26.08.17",
  replacementList: [
    {
      daysRemaining: -2,
      historyNumber: "803003009023",
      maximumExpiry: "2026-07-28",
      message: "한우 등심(803003009023), 최대 소비기한 2일 지남",
      partName: "한우 등심",
      practicalExpiry: "2026-07-21",
      severity: "expired",
    },
    {
      daysRemaining: 61,
      historyNumber: "803009603682",
      maximumExpiry: "2026-09-30",
      message: "수입 삼겹살(803009603682), 최대 소비기한 61일 남음",
      partName: "수입 삼겹살",
      practicalExpiry: "2026-09-23",
      severity: "warning",
    },
  ],
}

export const browserDesktopApi: KindMeatDesktopApi = {
  chooseArchiveDirectory: async () => null,
  chooseExcludedLabels: async () => [],
  chooseIndividualLabel: async () => null,
  chooseInventoryWorkbook: async () => null,
  chooseLabelFolder: async () => null,
  chooseOutputDirectory: async () => null,
  getSnapshot: async () => browserSnapshot,
  getConnection: async () => browserSnapshot.connection,
  listLabelFiles: async () => ({ kind: "loaded", labelFolder: "", relativePaths: [] }),
  openSplitLabelFolders: async () => ({
    kind: "unavailable",
    message: "데스크톱 앱에서만 수정한 폴더를 열 수 있습니다.",
  }),
  runValidation: async () => ({
    kind: "blocked",
    message: "승인된 MeatWatch API 설정이 필요합니다.",
    reason: "meatwatch_blocked",
  }),
  saveSettings: async (settings) => ({ ...browserSnapshot, settings }),
}

export const noticeScenarioApi: KindMeatDesktopApi = {
  ...browserDesktopApi,
  getSnapshot: async () => noticeScenarioSnapshot,
  listLabelFiles: async () => ({
    kind: "loaded",
    labelFolder: noticeScenarioSnapshot.settings.labelFolder,
    relativePaths: [
      "냉장/한우등심500g.lafx",
      "소고기/갈비살500g.lafx",
      "소고기/국거리500g.lafx",
      "소고기/불고기500g.lafx",
      "소고기/안심500g.lafx",
      "소고기/채끝500g.lafx",
      "돼지고기/가브리살500g(구이용).lafx",
      "돼지고기/목살500g.lafx",
      "돼지고기/수입삼겹살500g(구이용).lafx",
      "돼지고기/앞다리500g.lafx",
      "돼지고기/항정살500g.lafx",
    ],
  }),
  runValidation: async (request) => {
    const excludedPaths = new Set(request.mode === "bulk" ? request.excludedLabelPaths : [])
    const excludedHistoryNumbers = new Set(
      [...excludedPaths].flatMap((relativePath) => {
        if (relativePath === "냉장/한우등심500g.lafx") return ["803003009023"]
        if (relativePath === "돼지고기/수입삼겹살500g(구이용).lafx") return ["803009603682"]
        return []
      }),
    )
    const modifiedFiles = noticeScenarioResult.modifiedFiles.filter(
      (relativePath) => !excludedPaths.has(relativePath),
    )
    return {
      ...noticeScenarioResult,
      archivedCount: modifiedFiles.length > 0 ? noticeScenarioResult.archivedCount : 0,
      historySources: noticeScenarioResult.historySources.filter(
        (item) => !excludedPaths.has(item.relativePath),
      ),
      editedCount: modifiedFiles.length,
      failedFiles: noticeScenarioResult.failedFiles.filter(
        (file) => !excludedPaths.has(file.relativePath),
      ),
      modifiedFiles,
      replacementList: noticeScenarioResult.replacementList.filter(
        (item) => !excludedHistoryNumbers.has(item.historyNumber),
      ),
    }
  },
  saveSettings: async (settings) => ({ ...noticeScenarioSnapshot, settings }),
}
