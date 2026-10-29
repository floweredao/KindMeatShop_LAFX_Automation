import { ipcMain } from "electron"
import type {
  DesktopCompletedValidationResult,
  DesktopLabelExceptionRequest,
  DesktopLedgerLabelMap,
  DesktopProductLinkPrompt,
  DesktopProductLinkRequest,
  DesktopSnapshot,
  DesktopValidationRequest,
  DesktopValidationResult,
} from "../electron/contracts.ts"

// Fixed main-process answers for capturing the approved screens in the real Electron renderer.
// The data is synthetic; behavior of the real handlers is covered by the desktop tests.
const day = 24 * 60 * 60 * 1000
const now = Date.now()
const workspaceId = "0123456789abcdef0123456789abcdef"
const labelFolder = "C:\\친절정육점\\라벨"
const iso = (offsetDays: number) => new Date(now - offsetDays * day).toISOString()

const pork = [
  "수입 삼겹살500g(구이용)",
  "수입 삼겹살500g(수육용)",
  "수입 삼겹살500g(찌개용)",
  "수입목살500g(구이용)",
  "수입목살500g(찌개용)",
  "왕목살500g(구이용)",
  "왕목살1kg(찌개용)",
  "왕목살500g(제육용)",
  "등갈비(바베큐용)",
  "등갈비(쪽갈비용)",
  "등갈비 1kg",
  "가브리살500g",
  "한돈 앞다리살500g",
].map((name) => `돼지고기/${name}.lafx`)
const beef = [
  "미국산소갈비살(미국산)",
  "차돌박이",
  "선물세트 LA갈비",
  "부채살(미국산)",
  "소안심(호주산)",
  "수입 스지500g",
  "수입 사태500g",
].map((name) => `소고기/${name}.lafx`)
const relativePaths = [...beef, ...pork]
const modified: Record<string, string> = Object.fromEntries(
  relativePaths.map((path) => [path, iso(1)]),
)
modified["소고기/선물세트 LA갈비.lafx"] = new Date(new Date().setHours(9, 12, 0, 0)).toISOString()
modified["소고기/부채살(미국산).lafx"] = iso(106)
modified["소고기/소안심(호주산).lafx"] = iso(121)

let exclusions = [{ registeredAt: iso(88), relativePath: "소고기/선물세트 LA갈비.lafx" }]
let releases: { modifiedAt: string; relativePath: string; releasedAt: string }[] = []
let mappingAsked = false

function snapshot(): DesktopSnapshot {
  return {
    connection: { kind: "connected" },
    settings: {
      archiveDirectory: "",
      inventoryWorkbook: "C:\\친절정육점\\이력번호 관리대장.xlsx",
      labelFolder,
      meatWatchSystemId: "qa",
      mtraceServiceKey: "qa",
      openAtLogin: false,
      outputDirectory: "",
    },
    workspace: {
      autoExceptionReleases: releases.map((item) => ({ ...item, workspaceId })),
      enrolled: true,
      exclusions: exclusions.map((item) => ({ ...item, workspaceId })),
      kind: "ready",
      labelFolder,
      legacyMappings: [],
      migration: { available: false, previousWorkspace: null },
      productLinks: [],
      workspaceId,
    },
  }
}

const stew: DesktopProductLinkPrompt = {
  candidateDetails: [
    {
      historyNumbers: ["803005407690"],
      identity: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    },
    {
      historyNumbers: ["912009700435"],
      identity: { category: "수입 소고기", origin: "호주산", productName: "스지" },
    },
  ],
  candidates: [
    { category: "수입 소고기", origin: "미국산", productName: "스지" },
    { category: "수입 소고기", origin: "호주산", productName: "스지" },
  ],
  partName: "수입 스지",
  relativePath: "소고기/수입 스지500g.lafx",
  species: "beef",
}
const shank: DesktopProductLinkPrompt = {
  ...stew,
  partName: "수입 사태",
  relativePath: "소고기/수입 사태500g.lafx",
}

function completed(request: DesktopValidationRequest): DesktopCompletedValidationResult {
  const excluded = request.mode === "bulk" ? request.excludedLabelPaths : []
  const failedFiles: DesktopCompletedValidationResult["failedFiles"] = [
    {
      historyNumber: "803090008305",
      reason: "maximum_expiry_too_close",
      relativePath: "소고기/미국산소갈비살(미국산).lafx",
    },
    {
      historyNumber: "803090011207",
      reason: "maximum_expiry_too_close",
      relativePath: "소고기/차돌박이.lafx",
    },
    {
      historyNumber: "951089200145",
      reason: "history_number_other_product",
      relativePath: "돼지고기/수입 삼겹살500g(구이용).lafx",
    },
    {
      historyNumber: "002123456789",
      reason: "label_species_conflict",
      relativePath: "돼지고기/한돈 앞다리살500g.lafx",
    },
    {
      historyNumber: "915047900063",
      provider: "meatwatch_import",
      reason: "history_lookup_failed",
      relativePath: "돼지고기/왕목살500g(제육용).lafx",
    },
    { reason: "invalid_source", relativePath: "돼지고기/등갈비(쪽갈비용).lafx" },
  ]
  const failed = new Set(failedFiles.map((file) => file.relativePath))
  const modifiedFiles = relativePaths.filter(
    (path) => !failed.has(path) && !excluded.includes(path),
  )
  return {
    archivedCount: 0,
    completionEntryId: "11111111-1111-4111-8111-111111111111",
    editedCount: modifiedFiles.length,
    excludedLabelPaths: [...excluded],
    failedFiles,
    historySources: modifiedFiles.map((relativePath) => ({ relativePath, source: "xlsx" })),
    kind: "completed",
    modifiedFiles,
    outputPath: labelFolder,
    replacementList: [
      {
        daysRemaining: 21,
        historyNumber: "907084700015",
        maximumExpiry: "2026-11-19",
        message: "통삼겹살(오스트리아)(907084700015), 최대 소비기한 21일 남음",
        partName: "통삼겹살(오스트리아)",
        practicalExpiry: "2026-11-12",
        severity: "warning",
      },
      {
        daysRemaining: 26,
        historyNumber: "912009700435",
        maximumExpiry: "2026-11-24",
        message: "수입 목살(912009700435), 최대 소비기한 26일 남음",
        partName: "수입 목살",
        practicalExpiry: "2026-11-17",
        severity: "warning",
      },
    ],
  }
}

const ledgerMap: DesktopLedgerLabelMap = {
  kind: "ready",
  products: [
    {
      identity: { category: "수입 돼지고기", origin: "네덜란드", productName: "수입 삼겹살" },
      relativePaths: pork.slice(0, 3),
    },
    {
      identity: { category: "수입 돼지고기", origin: "칠레", productName: "수입 목살" },
      relativePaths: pork.slice(3, 5),
    },
    {
      identity: { category: "수입 돼지고기", origin: "미국산", productName: "왕목살" },
      relativePaths: pork.slice(5, 8),
    },
    {
      identity: { category: "수입 돼지고기", origin: "미국산", productName: "등갈비" },
      relativePaths: pork.slice(8, 11),
    },
    {
      identity: { category: "수입 돼지고기", origin: "포르투갈", productName: "항정살" },
      relativePaths: [],
    },
  ],
  unlinkedLabels: [{ reason: "no_product", relativePath: "돼지고기/가브리살500g.lafx" }],
}

function replace(channel: string, listener: Parameters<typeof ipcMain.handle>[1]) {
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, listener)
}

replace("kindmeat:get-snapshot", async () => snapshot())
replace("kindmeat:get-connection", async () => ({ kind: "connected" }))
replace("kindmeat:check-source-connection", async (_event, request: { source: string }) => ({
  kind: "ready",
  source: request.source,
}))
replace("kindmeat:list-label-files", async () => ({
  kind: "loaded",
  labelFolder,
  labels: relativePaths.map((relativePath) => ({
    modifiedAt: modified[relativePath] ?? iso(1),
    relativePath,
  })),
  relativePaths,
}))
replace("kindmeat:save-excluded-labels", async (_event, paths: readonly string[]) => {
  exclusions = paths.map(
    (relativePath) =>
      exclusions.find((item) => item.relativePath === relativePath) ?? {
        registeredAt: new Date().toISOString(),
        relativePath,
      },
  )
  return snapshot()
})
replace("kindmeat:save-label-exception", async (_event, request: DesktopLabelExceptionRequest) => {
  if (request.action === "keep_excluded")
    exclusions = exclusions.map((item) =>
      item.relativePath === request.relativePath
        ? { ...item, registeredAt: new Date().toISOString() }
        : item,
    )
  else
    releases = [
      ...releases,
      {
        modifiedAt: modified[request.relativePath] ?? iso(1),
        relativePath: request.relativePath,
        releasedAt: new Date().toISOString(),
      },
    ]
  return snapshot()
})
replace("kindmeat:save-product-link", async (_event, _link: DesktopProductLinkRequest) =>
  snapshot(),
)
replace("kindmeat:get-product-link-candidates", async (_event, relativePath: string) => ({
  ...stew,
  partName: "가브리살",
  relativePath,
}))
replace("kindmeat:get-ledger-label-map", async () => ledgerMap)
replace("kindmeat:open-source-file", async () => ({ kind: "opened", path: labelFolder }))
replace(
  "kindmeat:run-validation",
  async (_event, request: DesktopValidationRequest): Promise<DesktopValidationResult> => {
    if (!mappingAsked) {
      mappingAsked = true
      return { kind: "mapping_required", mappings: [stew, shank] }
    }
    return completed(request)
  },
)
