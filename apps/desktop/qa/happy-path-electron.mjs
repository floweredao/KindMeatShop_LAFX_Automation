import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { Temporal } from "@js-temporal/polyfill"
import { _electron as electron } from "@playwright/test"
import { editLafxCopy, editLafxDates } from "../../../src/lafx-copy-editor.ts"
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
const coldHistoryNumber = "130000000001"
const historyNumber = "915047900063"
const manufacturingDate = Temporal.PlainDate.from("2026-07-30")
const standardLabels = ["항정살(구이용)500g.lafx", "항정살(수육용)500g.lafx"]
const coldLabel = "냉장/호주 앞다리살500g.lafx"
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
  if (await window.getByRole("status", { name: "라벨 수정 완료" }).isVisible()) {
    await window.getByRole("button", { name: "새 라벨 수정 시작" }).click()
    await window.getByRole("button", { name: "라벨 검증 및 수정" }).waitFor()
  }
  await window.getByRole("button", { name: "라벨 검증 및 수정" }).click()
  const completionStatus = window.getByRole("status", { name: "라벨 수정 완료" })
  await completionStatus.waitFor()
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

await mkdir(evidenceDirectory, { recursive: true })
await mkdir(refrigeratedEvidenceDirectory, { recursive: true })
const fixture = await createSessionFixture(
  [["돼지고기", "항정살", "국내산", historyNumber]],
  labelNames,
  coldHistoryNumber,
)
await writeFile(
  path.join(fixture.labelFolder, ...coldLabel.split("/")),
  makeEditableLafxWithHistoryHeadingFixture("이력번호(묶음번호)", coldHistoryNumber),
)
const userDataDirectory = await mkdtemp(path.join(tmpdir(), "kindmeat-happy-path-electron-"))
const configFile = path.join(fixture.root, "qa-config.json")
const lookupFile = path.join(fixture.root, "qa-lookups.json")
const resultFile = path.join(fixture.root, "qa-result.json")
const individualLabelPath = path.join(fixture.labelFolder, ...coldLabel.split("/"))
let desktopApp

try {
  const baseConfig = {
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
  await window.getByRole("button", { name: "설정 저장" }).click()
  await window.getByText("설정을 저장했습니다.").waitFor()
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
      expiredResult.editedCount === 1 &&
      expiredResult.dateOnlyLabels.length === 1 &&
      expiredResult.replacementList[0]?.severity === "expired" &&
      expiredResult.failedFiles.length === 2,
    `Expired standard labels were not excluded while cold embedded history continued: ${JSON.stringify(expiredResult)}`,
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
      normalResult.dateOnlyLabels.length === 1 &&
      JSON.stringify(normalLookups.toSorted()) ===
        JSON.stringify([coldHistoryNumber, historyNumber].toSorted()) &&
      normalResult.replacementList.length === 0,
    "Normal bulk session did not look up the cold embedded history beside standard XLSX histories",
  )
  await window.getByRole("button", { name: "소고기·돼지고기 폴더 나란히 열기" }).click()
  const splitFolderFeedback =
    "수정한 소고기와 돼지고기 폴더를 좌우로 열 수 없습니다. 검증 결과에 두 폴더가 있는지 확인하세요."
  await window.getByText(splitFolderFeedback).waitFor()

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
  await window.getByText("냉장 라벨은 XLSX를 사용하지 않습니다").waitFor()
  await writeScenario({ sessionId: "individual-cold", slaughterStartDate: "2025-02-14" })
  await window.getByRole("button", { name: "라벨 검증 및 수정" }).click()
  await window.getByRole("status", { name: "라벨 수정 완료" }).waitFor()
  await captureState(window, "individual-cold")
  const individualResult = JSON.parse(await readFile(resultFile, "utf8"))
  const individualLookups = JSON.parse(await readFile(lookupFile, "utf8"))
  assertCondition(
    individualResult.kind === "completed" &&
      individualResult.editedCount === 1 &&
      individualResult.dateOnlyLabels.length === 1 &&
      JSON.stringify(individualLookups) === JSON.stringify([coldHistoryNumber]) &&
      individualResult.modifiedFiles[0] === coldLabel,
    "Individual cold session did not look up and date-edit exactly the chosen embedded history",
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
    const expected =
      labelName === coldLabel
        ? editLafxDates(source, {
            manufacturingDate,
            practicalExpiry: manufacturingDate.add({ days: 6 }),
          })
        : editLafxCopy(source, {
            historyNumber,
            manufacturingDate,
            practicalExpiry: manufacturingDate.add({ months: 6 }),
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
  const individualNames = await readdir(path.join(individualOutput, "냉장"))
  assertCondition(
    individualNames.length === 1 && individualNames[0] === "호주 앞다리살500g.lafx",
    "Individual output contains files other than the selected cold label",
  )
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
        refrigeratedHistoryNumberAccepted: true,
        refrigeratedHistoryNumberLookedUpFromLabel: true,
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
