import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { Temporal } from "@js-temporal/polyfill"
import { _electron as electron } from "@playwright/test"
import ExcelJS from "exceljs"
import { editLafxCopy } from "../../../src/lafx-copy-editor.ts"
import { inspectLafx } from "../../../src/lafx-inspection.ts"
import {
  INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME,
  PATCHED_LABEL_DIRECTORY_NAME,
} from "../../../src/patched-label-output.ts"
import { makeEditableLafxWithHistoryHeadingFixture } from "../../../tests/lafx-test-fixture.ts"
import { createSessionFixture, removeSessionFixture } from "../../../tests/session-test-support.ts"

const executeFile = promisify(execFile)
const evidenceDirectory =
  process.argv[2] ??
  process.env.KINDMEAT_QA_EVIDENCE_DIRECTORY ??
  ".omo/evidence/kindmeat/product-ui/real-session-happy-path"
const refrigeratedEvidenceDirectory = path.join(evidenceDirectory, "refrigerated-history")
const bridgePath = path.resolve(process.argv[3] ?? ".omo/qa/happy-path-bridge.mjs")
const coldHistoryNumber = "112345678901"
const alternateColdHistoryNumber = "212345678901"
const embeddedColdHistoryNumber = "130000000001"
const historyNumber = "915047900063"
const manufacturingDate = Temporal.PlainDate.from("2026-07-30")
const standardLabels = ["항정살(구이용)500g.lafx", "항정살(수육용)500g.lafx"]
const coldLabel = "돼지고기/냉장/앞다리살500g.lafx"
const labelNames = [...standardLabels, coldLabel]
const captureMetrics = []

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

function assertCondition(condition, message) {
  if (!condition) throw new Error(message)
}

async function captureFailureDiagnostics(window) {
  const state = await window.evaluate(() => ({
    buttons: [...document.querySelectorAll("button")].map((button) => ({
      disabled: button.disabled,
      text: button.textContent?.trim() ?? "",
    })),
    headings: [...document.querySelectorAll("h1, h2, h3")].map(
      (heading) => heading.textContent?.trim() ?? "",
    ),
    title: document.title,
    url: location.href,
  }))
  await Promise.all([
    window.screenshot({
      path: path.join(evidenceDirectory, "failure-state.png"),
      fullPage: true,
      timeout: 60_000,
    }),
    writeFile(
      path.join(evidenceDirectory, "failure-state.json"),
      `${JSON.stringify(state, null, 2)}\n`,
      "utf8",
    ),
  ])
}

function allowedByteDiff(source, output, edits) {
  if (source.byteLength !== output.byteLength) {
    return { changedByteCount: null, onlyAllowedSpansChanged: false }
  }
  let changedByteCount = 0
  let onlyAllowedSpansChanged = true
  for (let index = 0; index < source.byteLength; index += 1) {
    if (source[index] === output[index]) continue
    changedByteCount += 1
    if (!edits.some((edit) => index >= edit.outputStart && index < edit.outputEnd)) {
      onlyAllowedSpansChanged = false
    }
  }
  return { changedByteCount, onlyAllowedSpansChanged }
}

async function captureState(window, name) {
  for (const viewport of [
    { height: 800, width: 375 },
    { height: 800, width: 768 },
    { height: 800, width: 1280 },
  ]) {
    await window.setViewportSize(viewport)
    await window.mouse.move(viewport.width - 8, 8)
    await window.locator(".main-content").evaluate((element) => {
      element.scrollTop = 0
    })
    captureMetrics.push(
      await window.evaluate(
        ({ height, name, width }) => ({
          bodyWidth: document.body.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          height,
          name,
          scrollWidth: document.documentElement.scrollWidth,
          width,
        }),
        { ...viewport, name },
      ),
    )
    await window.screenshot({
      path: path.join(evidenceDirectory, `${name}-${viewport.width}-top.png`),
      timeout: 60_000,
    })
    if (name === "three-month-warning") {
      await window.locator('.work-summary .inline-alert[data-tone="warning"]').screenshot({
        path: path.join(evidenceDirectory, `${name}-${viewport.width}-warning-summary.png`),
        timeout: 60_000,
      })
    }
    await window.locator(".main-content").evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await window.mouse.move(viewport.width - 8, 8)
    await window.screenshot({
      path: path.join(evidenceDirectory, `${name}-${viewport.width}-bottom.png`),
      timeout: 60_000,
    })
  }
}

async function runBulkScenario(window, writeScenario, resultFile, scenario) {
  await writeScenario(scenario)
  const newRunButton = window.getByRole("button", { name: "새 라벨 수정 시작" })
  if (await newRunButton.isVisible()) {
    await newRunButton.click()
    await window.getByRole("button", { name: "라벨 검증 및 수정" }).waitFor()
  }
  await window.getByRole("button", { name: "라벨 검증 및 수정" }).click()
  const completionStatus = window.getByRole("status", {
    name: scenario.sessionId === "expired" ? "수정된 라벨 없음" : "라벨 수정 완료",
  })
  await completionStatus.waitFor()
  if (scenario.sessionId === "expired") {
    await window.getByText("안전 기준을 통과하지 못해 모든 라벨이 제외되었습니다.").waitFor()
  }
  if (scenario.sessionId === "three-month-warning") {
    await window
      .getByText(/최대 소비기한 92일 남음/u)
      .first()
      .waitFor()
  }
  assertCondition(
    (await completionStatus.evaluate((element) => element.tagName)) !== "BUTTON",
    "Completed state remained an inert button",
  )
  assertCondition(
    (await window.getByText("이력 조회 준비됨").count()) === 0,
    "Connected banner remained visible after completion",
  )
  await window.locator(".work-summary").waitFor()
  assertCondition(
    await window.evaluate(() => {
      const summary = document.querySelector(".validation-results")
      const workbenchHeading = document.querySelector(".validation-workbench-header")
      return (
        summary !== null &&
        workbenchHeading !== null &&
        Boolean(
          summary.compareDocumentPosition(workbenchHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
        )
      )
    }),
    "Completed work summary did not appear above the workbench",
  )
  await captureState(window, scenario.sessionId)
  return JSON.parse(await readFile(resultFile, "utf8"))
}

async function writeAmbiguousInventoryWorkbook(inventoryWorkbook) {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("이력번호")
  sheet.addRow(["품목", "상품명", "원산지", "이력번호"])
  sheet.addRow(["돼지고기", "항정살", "국내산", historyNumber])
  sheet.addRow(["돼지고기", "앞다리살", "국내산", coldHistoryNumber])
  sheet.addRow(["수입 돼지고기", "앞다리살", "미국산", alternateColdHistoryNumber])
  await workbook.xlsx.writeFile(inventoryWorkbook)
}

await mkdir(evidenceDirectory, { recursive: true })
await mkdir(refrigeratedEvidenceDirectory, { recursive: true })
const fixture = await createSessionFixture(
  [
    ["돼지고기", "항정살", "국내산", historyNumber],
    ["돼지고기", "앞다리살", "국내산", coldHistoryNumber],
  ],
  labelNames,
  embeddedColdHistoryNumber,
)
await writeFile(
  path.join(fixture.labelFolder, ...coldLabel.split("/")),
  makeEditableLafxWithHistoryHeadingFixture("이력번호(묶음번호)", embeddedColdHistoryNumber),
)
const userDataDirectory = await mkdtemp(path.join(tmpdir(), "kindmeat-happy-path-electron-"))
const configFile = path.join(fixture.root, "qa-config.json")
const lookupFile = path.join(fixture.root, "qa-lookups.json")
const resultFile = path.join(fixture.root, "qa-result.json")
const individualLabelPath = path.join(fixture.labelFolder, ...coldLabel.split("/"))
let desktopApp

try {
  const baseConfig = {
    alternateColdHistoryNumber,
    archiveDirectory: path.join(fixture.root, "selected-archive"),
    coldHistoryNumber,
    historyNumber,
    individualLabelPath,
    inventoryWorkbook: fixture.inventoryWorkbook,
    labelFolder: fixture.labelFolder,
    lookupFile,
    manufacturingDate: manufacturingDate.toString(),
    meatWatchSystemId: "qa-local",
    outputDirectory: fixture.outputDirectory,
    resultFile,
  }
  const writeScenario = async (scenario) => {
    await writeFile(
      configFile,
      `${JSON.stringify({ ...baseConfig, ...scenario }, null, 2)}\n`,
      "utf8",
    )
  }
  await writeScenario({ sessionId: "expired", slaughterStartDate: "2024-07-29" })
  const [commitResult, worktreeResult] = await Promise.all([
    executeFile("git", ["rev-parse", "HEAD"], { cwd: process.cwd() }),
    executeFile("git", ["status", "--short"], { cwd: process.cwd() }),
  ])
  const provenance = {
    commitSha: commitResult.stdout.trim(),
    worktreeStatus: worktreeResult.stdout.trim(),
  }
  const sourceHashesBefore = await fixture.sourceHashes()
  const originalWorkbookBytes = await readFile(fixture.inventoryWorkbook)
  desktopApp = await electron.launch({
    args: [".", `--user-data-dir=${userDataDirectory}`],
    cwd: process.cwd(),
    env: {
      ...process.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
      KINDMEAT_DESKTOP_QA_BRIDGE: bridgePath,
      KINDMEAT_DESKTOP_QA_CONFIG: configFile,
    },
  })
  const window = await desktopApp.firstWindow()
  await window.emulateMedia({ reducedMotion: "reduce" })
  await window.getByRole("heading", { level: 1, name: "전체 라벨 수정" }).waitFor()
  await window.getByRole("button", { name: "설정" }).click()
  const fields = window.locator(".file-setting-field")
  for (let index = 0; index < 4; index += 1) await fields.nth(index).getByRole("button").click()
  await window.getByLabel("MeatWatch 시스템 ID").fill(baseConfig.meatWatchSystemId)
  await window.getByLabel("Mtrace 공공데이터 인증키").fill("qa-mtrace-key")
  await window.getByRole("button", { name: "설정 저장" }).click()
  await window.getByText("설정을 저장했습니다.").waitFor()
  await window.getByText("이력 조회 준비됨").waitFor()
  await window.getByText("Mtrace API 연결됨").waitFor()
  await window.locator(".connection-panel").screenshot({
    path: path.join(evidenceDirectory, "provider-readiness-separated.png"),
  })
  await window.getByRole("button", { name: "예외 파일 선택" }).click()
  const selectedExclusions = window.getByRole("list", { name: "예외 파일 목록" })
  await selectedExclusions.waitFor()
  assertCondition(
    (await selectedExclusions.getByRole("listitem").count()) === 1 &&
      (await selectedExclusions.getByText(coldLabel, { exact: true }).isVisible()) &&
      (await selectedExclusions.getByRole("checkbox").count()) === 0,
    "Settings did not show exactly the native-picker-selected exception",
  )
  await window.locator(".exclusion-label-list").screenshot({
    path: path.join(evidenceDirectory, "selected-exclusion-visible.png"),
  })
  await selectedExclusions.getByRole("button", { name: `${coldLabel} 선택 해제` }).click()
  await window.getByText("선택한 예외 파일이 없습니다.").waitFor()
  await window.getByRole("button", { exact: true, name: "전체 라벨 수정" }).click()
  await window.getByRole("heading", { level: 1, name: "전체 라벨 수정" }).waitFor()

  const expiredResult = await runBulkScenario(window, writeScenario, resultFile, {
    sessionId: "expired",
    slaughterStartDate: "2024-07-29",
  })
  assertCondition(
    expiredResult.kind === "completed" &&
      expiredResult.editedCount === 0 &&
      expiredResult.historySources.length === 0 &&
      expiredResult.replacementList[0]?.severity === "expired" &&
      expiredResult.failedFiles.length === 3,
    `Expired API-validated labels were not all excluded: ${JSON.stringify(expiredResult)}`,
  )

  const warningResult = await runBulkScenario(window, writeScenario, resultFile, {
    sessionId: "three-month-warning",
    slaughterStartDate: "2024-10-30",
  })
  assertCondition(
    warningResult.kind === "completed" &&
      warningResult.editedCount === 3 &&
      warningResult.replacementList[0]?.severity === "warning" &&
      warningResult.replacementList[0]?.daysRemaining === 92,
    "Three-calendar-month boundary did not produce the replacement warning",
  )

  const normalResult = await runBulkScenario(window, writeScenario, resultFile, {
    sessionId: "normal",
    slaughterStartDate: "2025-02-14",
  })
  const normalLookups = JSON.parse(await readFile(lookupFile, "utf8"))
  assertCondition(
    normalResult.kind === "completed" &&
      normalResult.editedCount === 3 &&
      normalResult.historySources.every((item) => item.source === "xlsx") &&
      JSON.stringify(normalLookups.toSorted()) ===
        JSON.stringify(
          [`meatwatch_import:${historyNumber}`, `mtrace_domestic:${coldHistoryNumber}`].toSorted(),
        ) &&
      normalResult.replacementList.length === 0,
    "Normal bulk session did not route standard and cold XLSX histories to their providers",
  )
  const splitFolderBridgeResult = await window.evaluate(() =>
    window.kindMeatDesktop.openSplitLabelFolders(),
  )
  assertCondition(
    splitFolderBridgeResult.kind === "opened",
    `Unexpected split-folder bridge result: ${JSON.stringify(splitFolderBridgeResult)}`,
  )
  await window.getByRole("button", { name: "소고기·돼지고기 폴더 나란히 열기" }).click()
  const splitFolderFeedback = await window.locator(".nav-split-folder-feedback").textContent()
  assertCondition(
    splitFolderFeedback === "수정한 소고기·돼지고기 폴더를 나란히 열었습니다.",
    `Unexpected split-folder feedback: ${splitFolderFeedback ?? "missing"}`,
  )

  await window.getByRole("button", { name: "개별 라벨 수정" }).click()
  await window.getByRole("status", { name: "라벨 수정 완료" }).waitFor()
  await window.getByRole("heading", { name: "이번 작업 요약" }).waitFor()
  const sidebar = window.getByRole("complementary", { name: "주요 메뉴" })
  await sidebar.getByRole("button", { name: "소고기·돼지고기 폴더 나란히 열기" }).waitFor()
  await window.getByRole("button", { name: "설정" }).click()
  await sidebar.getByRole("button", { name: "소고기·돼지고기 폴더 나란히 열기" }).waitFor()
  await window.getByRole("button", { exact: true, name: "전체 라벨 수정" }).click()
  await window.getByRole("heading", { name: "이번 작업 요약" }).waitFor()
  await window.getByRole("button", { name: "새 라벨 수정 시작" }).click()
  await window.getByRole("button", { name: "개별 라벨 수정" }).click()
  await window.getByRole("button", { name: "개별 라벨 선택" }).click()
  await window.getByText(/inventory\.xlsx/u).waitFor()
  await writeAmbiguousInventoryWorkbook(fixture.inventoryWorkbook)
  await writeScenario({ sessionId: "individual-cold", slaughterStartDate: "2025-02-14" })
  await window.getByRole("button", { name: "라벨 검증 및 수정" }).click()
  const mappingDialog = window.getByRole("dialog", { name: "상품 연결 확인" })
  await mappingDialog.waitFor()
  await mappingDialog.screenshot({
    path: path.join(evidenceDirectory, "product-mapping-selection.png"),
  })
  await mappingDialog.getByRole("button", { name: "국내산 앞다리살 선택" }).click()
  await window.getByRole("status", { name: "라벨 수정 완료" }).waitFor()
  await captureState(window, "individual-cold")
  const individualResult = JSON.parse(await readFile(resultFile, "utf8"))
  const individualLookups = JSON.parse(await readFile(lookupFile, "utf8"))
  assertCondition(
    individualResult.kind === "completed" &&
      individualResult.editedCount === 1 &&
      individualResult.historySources[0]?.source === "xlsx" &&
      JSON.stringify(individualLookups) ===
        JSON.stringify([`mtrace_domestic:${coldHistoryNumber}`]) &&
      individualResult.modifiedFiles[0] === coldLabel,
    "Individual cold session did not use the current XLSX history through Mtrace",
  )
  await window.locator(".main-content").evaluate((element) => {
    element.scrollTop = 0
  })
  await window.locator(".validation-workbench").screenshot({
    path: path.join(refrigeratedEvidenceDirectory, "desktop-green.png"),
    timeout: 60_000,
  })

  const outputDateSuffix = "26.07.30"
  const bulkOutput = path.join(
    fixture.outputDirectory,
    `${PATCHED_LABEL_DIRECTORY_NAME}_${outputDateSuffix}`,
  )
  const individualOutput = path.join(
    fixture.outputDirectory,
    `${INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME}_${outputDateSuffix}`,
  )
  const comparisons = []
  for (const labelName of labelNames) {
    const source = await readFile(path.join(fixture.labelFolder, ...labelName.split("/")))
    const output = await readFile(path.join(bulkOutput, ...labelName.split("/")))
    const expected = editLafxCopy(source, {
      historyNumber: labelName === coldLabel ? coldHistoryNumber : historyNumber,
      manufacturingDate,
      practicalExpiry:
        labelName === coldLabel
          ? manufacturingDate.add({ days: 6 })
          : manufacturingDate.add({ months: 6 }),
    })
    assertCondition(expected.ok, `Expected editor rejected ${labelName}`)
    if (!expected.ok) continue
    assertCondition(output.equals(expected.bytes), `Desktop output bytes diverged for ${labelName}`)
    const sourceInspection = inspectLafx(source)
    const outputInspection = inspectLafx(output)
    const byteDiff = allowedByteDiff(source, output, expected.edits)
    assertCondition(
      sourceInspection.ok &&
        outputInspection.ok &&
        sourceInspection.entityCount === outputInspection.entityCount &&
        byteDiff.onlyAllowedSpansChanged,
      `Structure or untouched bytes changed for ${labelName}`,
    )
    comparisons.push({
      ...byteDiff,
      edits: expected.edits,
      labelName,
      outputSha256: sha256(output),
      sourceSha256: sha256(source),
    })
  }
  const individualNames = await readdir(path.join(individualOutput, "돼지고기", "냉장"))
  assertCondition(
    individualNames.length === 1 && individualNames[0] === "앞다리살500g.lafx",
    "Individual output contains files other than the selected cold label",
  )
  await writeFile(fixture.inventoryWorkbook, originalWorkbookBytes)
  const sourceHashesAfter = await fixture.sourceHashes()
  assertCondition(
    JSON.stringify(sourceHashesAfter) === JSON.stringify(sourceHashesBefore),
    "Source fixture hashes changed",
  )
  const archiveNames = await readdir(baseConfig.archiveDirectory)
  assertCondition(
    archiveNames.includes(`${PATCHED_LABEL_DIRECTORY_NAME}_보관_normal`),
    "Previous bulk output was not archived before the normal generation",
  )

  await cp(fixture.labelFolder, path.join(evidenceDirectory, "source-labels"), { recursive: true })
  await cp(bulkOutput, path.join(evidenceDirectory, "bulk-output-labels"), { recursive: true })
  await cp(individualOutput, path.join(evidenceDirectory, "individual-output-labels"), {
    recursive: true,
  })
  const individualOutputBeforeHistoryReset = await readFile(
    path.join(individualOutput, ...coldLabel.split("/")),
  )
  await window.getByRole("button", { name: "완료 내역 초기화" }).click()
  const clearHistoryDialog = window.getByRole("dialog", {
    name: "완료 내역을 모두 삭제할까요?",
  })
  await clearHistoryDialog.waitFor()
  await clearHistoryDialog.screenshot({
    path: path.join(evidenceDirectory, "clear-history-confirmation.png"),
  })
  await clearHistoryDialog.getByRole("button", { name: "취소" }).click()
  await window.getByText("총 4건").waitFor()
  await window.getByRole("button", { name: "완료 내역 초기화" }).click()
  await window.getByRole("button", { name: "완료 내역 모두 삭제" }).click()
  await window.getByText("총 0건").waitFor()
  const individualOutputAfterHistoryReset = await readFile(
    path.join(individualOutput, ...coldLabel.split("/")),
  )
  assertCondition(
    individualOutputAfterHistoryReset.equals(individualOutputBeforeHistoryReset),
    "Completion history reset changed a generated label file",
  )
  const runtime = await window.evaluate(() => ({
    bodyWidth: document.body.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    desktopBridge: typeof window.kindMeatDesktop,
    nodeRequire: typeof globalThis.require,
    title: document.title,
  }))
  await writeFile(
    path.join(evidenceDirectory, "report.json"),
    `${JSON.stringify(
      {
        archiveNames,
        captureMetrics,
        comparisons,
        expiredResult,
        individualResult,
        individualLookups,
        normalLookups,
        normalResult,
        provenance,
        embeddedHistoryReplacedByXlsx: true,
        refrigeratedXlsxHistoryUsed: true,
        productMappingSelectedAndReused: true,
        sourceReadinessSeparated: true,
        historyResetConfirmedMetadataOnly: true,
        runtime,
        completionStatusIsNonButton: true,
        connectedBannerHiddenAfterCompletion: true,
        completedHistoryPersistedAcrossTabs: true,
        completedSummaryAboveWorkbench: true,
        selectedExclusionVisible: true,
        sourceHashesPreserved: true,
        splitFolderFeedback,
        warningResult,
      },
      null,
      2,
    )}\n`,
    "utf8",
  )
} catch (error) {
  const failureWindow = desktopApp?.windows()[0]
  if (failureWindow !== undefined) {
    await captureFailureDiagnostics(failureWindow)
  }
  throw error
} finally {
  await desktopApp?.close()
  await removeSessionFixture(fixture)
  await rm(userDataDirectory, { force: true, recursive: true })
}
