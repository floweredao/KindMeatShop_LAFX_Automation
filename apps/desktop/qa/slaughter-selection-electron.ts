import { watch } from "node:fs"
import { mkdir, readFile } from "node:fs/promises"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import ExcelJS from "exceljs"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import { createAppStateStore } from "../electron/app-state-store.ts"
import { assertPngs, readActions, writeJson } from "./provenance-workflow-evidence.ts"
import {
  assertQa,
  cleanupFixture,
  createQaFixture,
  exists,
  hashTree,
  launchQa,
  type QaConfig,
  replaceUtf16,
  writeQaConfig,
} from "./provenance-workflow-support.ts"

const histories = {
  original: "951089200145",
  xlsx: "915047900063",
  manual: "912009700435",
  newest: "917090000815",
  ambiguous: "917090000816",
} as const
const labels = [
  "돼지고기/수입삼겹살(구이용)500g.lafx",
  "돼지고기/수입삼겹살(구이용)600g.lafx",
] as const
const evidenceDirectory = path.resolve(process.argv[2] ?? ".omo/qa/slaughter-selection")
const bridgePath = path.resolve(process.argv[3] ?? ".omo/qa/provenance-workflow-bridge.mjs")
await mkdir(evidenceDirectory, { recursive: true })
const fixture = await createQaFixture({
  embeddedHistory: histories.original,
  labels,
  productText: "원본상품",
  xlsxHistory: histories.xlsx,
})
const configPath = path.join(fixture.userDataDirectory, "qa-config.json")
const actionLogFile = path.join(evidenceDirectory, "action-log.json")
const periods = {
  [histories.original]: { startDate: "2026-08-20", endDate: null },
  [histories.xlsx]: { startDate: "2026-08-23", endDate: null },
  [histories.manual]: { startDate: "2026-08-25", endDate: null },
  [histories.newest]: { startDate: "2026-08-28", endDate: null },
  [histories.ambiguous]: { startDate: "2026-08-28", endDate: null },
}
const baseConfig: QaConfig = {
  actionLogFile,
  archiveDirectory: fixture.archiveDirectory,
  gatewayMode: "ready",
  gatewayReleaseFile: null,
  individualLabelPath: path.join(fixture.labelFolder, ...labels[1].split("/")),
  inventoryWorkbook: fixture.inventoryWorkbook,
  labelFolder: fixture.labelFolder,
  ledgerPath: fixture.ledgerPath,
  manufacturingDate: "2026-09-01",
  outputDirectory: fixture.outputDirectory,
  sessionId: "slaughter-initial",
  slaughterPeriods: periods,
  slaughterStartDate: "2026-08-20",
  stateFile: fixture.stateFile,
}
const originals = await hashTree(fixture.labelFolder)
let desktopApp: Awaited<ReturnType<typeof launchQa>>["app"] | undefined

async function latestOutput(): Promise<string> {
  const state = await createAppStateStore(fixture.stateFile).read()
  const output = state.completionHistory[0]?.result.outputPath
  assertQa(output !== null && output !== undefined, "Missing completed output")
  return output
}

async function verifyHistory(relativePath: string, expected: string): Promise<void> {
  const bytes = await readFile(path.join(await latestOutput(), ...relativePath.split("/")))
  assertQa(String(locateLafxHistoryNumber(bytes)) === expected, `Wrong history in ${relativePath}`)
}

async function updateWorkbook(historyNumber: string): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(fixture.inventoryWorkbook)
  const sheet = workbook.getWorksheet(1)
  assertQa(sheet !== undefined, "Missing fixture worksheet")
  sheet.getCell("D2").value = historyNumber
  await workbook.xlsx.writeFile(fixture.inventoryWorkbook)
}

function activeHistories(): string {
  const database = new DatabaseSync(fixture.ledgerPath, { readOnly: true })
  try {
    return JSON.stringify(
      database
        .prepare(
          "SELECT relative_path, adopted_history_number, slaughter_date, slaughter_end_date FROM history_adoptions WHERE status='active' ORDER BY relative_path",
        )
        .all(),
    )
  } finally {
    database.close()
  }
}

async function observeBlockedRun(sessionId: string, trigger: () => Promise<void>): Promise<void> {
  const completed = Promise.withResolvers<void>()
  const watcher = watch(path.dirname(actionLogFile), (_event, name) => {
    if (name?.toString() !== path.basename(actionLogFile)) return
    void readActions(actionLogFile).then((actions) => {
      const result = actions.find(
        (action) => action.sessionId === sessionId && action.event === "run-result",
      )
      if (result === undefined) return
      if (result.detail["kind"] === "blocked") completed.resolve()
      else completed.reject(new Error(`${sessionId} did not return blocked`))
    }, completed.reject)
  })
  const timeout = setTimeout(
    () => completed.reject(new Error(`${sessionId} did not finish`)),
    30_000,
  )
  try {
    await Promise.all([trigger(), completed.promise])
  } finally {
    clearTimeout(timeout)
    watcher.close()
  }
}

try {
  await writeQaConfig(configPath, baseConfig)
  let launched = await launchQa({
    bridgePath,
    configPath,
    userDataDirectory: fixture.userDataDirectory,
  })
  desktopApp = launched.app
  let page = launched.page
  await page.setViewportSize({ width: 1280, height: 800 })

  async function runCompleted(sessionId: string): Promise<void> {
    await writeQaConfig(configPath, { ...baseConfig, sessionId })
    await page.getByRole("button", { name: "라벨 검증 및 수정" }).click()
    await page.getByRole("status", { name: "라벨 수정 완료" }).waitFor()
    assertQa((await page.getByRole("dialog").count()) === 0, "Unique latest history prompted")
  }

  await runCompleted("slaughter-initial")
  for (const label of labels) await verifyHistory(label, histories.xlsx)
  await page.screenshot({ path: path.join(evidenceDirectory, "initial-latest-xlsx.png") })
  await replaceUtf16(
    path.join(await latestOutput(), ...labels[0].split("/")),
    histories.xlsx,
    histories.manual,
  )
  await page.getByRole("button", { name: "새 라벨 수정 시작" }).click()
  await runCompleted("slaughter-manual")
  await verifyHistory(labels[0], histories.manual)
  await page.screenshot({ path: path.join(evidenceDirectory, "newer-manual.png") })

  await page.getByRole("button", { name: "새 라벨 수정 시작" }).click()
  await page.getByRole("button", { name: "개별 라벨 수정" }).click()
  await page.getByRole("button", { name: "개별 라벨 선택" }).click()
  await runCompleted("slaughter-individual")
  await verifyHistory(labels[1], histories.xlsx)
  await desktopApp.close()
  desktopApp = undefined
  await writeQaConfig(configPath, { ...baseConfig, sessionId: "slaughter-restart" })
  launched = await launchQa({
    bridgePath,
    configPath,
    userDataDirectory: fixture.userDataDirectory,
  })
  desktopApp = launched.app
  page = launched.page
  await runCompleted("slaughter-restart")
  await verifyHistory(labels[0], histories.manual)
  await verifyHistory(labels[1], histories.xlsx)
  await page.screenshot({ path: path.join(evidenceDirectory, "restart-after-individual.png") })

  await updateWorkbook(histories.newest)
  await page.getByRole("button", { name: "새 라벨 수정 시작" }).click()
  await runCompleted("slaughter-newer-xlsx")
  for (const label of labels) await verifyHistory(label, histories.newest)
  await updateWorkbook(histories.xlsx)
  await page.getByRole("button", { name: "새 라벨 수정 시작" }).click()
  await runCompleted("slaughter-old-xlsx")
  for (const label of labels) await verifyHistory(label, histories.newest)
  await page.screenshot({ path: path.join(evidenceDirectory, "database-prevents-regression.png") })

  await page.getByRole("button", { name: "새 라벨 수정 시작" }).click()
  await writeQaConfig(configPath, { ...baseConfig, sessionId: "slaughter-older-correction" })
  await page.getByRole("button", { name: "현장 이력번호 정정" }).click()
  const correction = page.getByRole("dialog", { name: "현장 이력번호 정정" })
  await correction.getByLabel("정정할 라벨").selectOption(labels[0])
  await correction.getByLabel("새 이력번호").fill(histories.original)
  await correction.getByLabel("새 이력번호").press("Enter")
  await page.getByRole("status", { name: "라벨 수정 완료" }).waitFor()
  await verifyHistory(labels[0], histories.newest)
  assertQa((await page.getByRole("dialog").count()) === 0, "Older correction remained pending")
  await page.screenshot({ path: path.join(evidenceDirectory, "older-correction-retains-db.png") })

  const acceptedBefore = activeHistories()
  const currentOutput = await latestOutput()
  await replaceUtf16(
    path.join(currentOutput, ...labels[0].split("/")),
    histories.newest,
    histories.ambiguous,
  )
  const currentBefore = await hashTree(currentOutput)
  await page.getByRole("button", { name: "새 라벨 수정 시작" }).click()
  for (const scenario of [
    { name: "equal-dates", config: baseConfig },
    {
      name: "overlapping-dates",
      config: {
        ...baseConfig,
        slaughterPeriods: {
          ...periods,
          [histories.ambiguous]: { startDate: "2026-08-27", endDate: "2026-08-29" },
        },
      },
    },
    {
      name: "provider-unavailable",
      config: { ...baseConfig, gatewayMode: "unavailable" as const },
    },
  ]) {
    await writeQaConfig(configPath, { ...scenario.config, sessionId: scenario.name })
    await observeBlockedRun(scenario.name, async () => {
      await page.getByRole("button", { name: /^(라벨 검증 및 수정|다시 시도)$/u }).click()
    })
    await page
      .getByRole("alert")
      .filter({ hasText: /도축|조회/u })
      .first()
      .waitFor()
    assertQa(activeHistories() === acceptedBefore, `${scenario.name} advanced DB history`)
    assertQa(
      JSON.stringify(await hashTree(currentOutput)) === JSON.stringify(currentBefore),
      `${scenario.name} changed output bytes`,
    )
    const actions = await readActions(actionLogFile)
    assertQa(
      actions.some(
        (action) =>
          action.sessionId === scenario.name &&
          action.event === "run-result" &&
          action.detail["kind"] === "blocked",
      ),
      `${scenario.name} did not return a blocked desktop result`,
    )
    await page.screenshot({ path: path.join(evidenceDirectory, `${scenario.name}.png`) })
  }
  await replaceUtf16(
    path.join(currentOutput, ...labels[0].split("/")),
    histories.ambiguous,
    histories.newest,
  )
  await replaceUtf16(path.join(currentOutput, ...labels[0].split("/")), "원본상품", "변조문구")
  const unsafeBefore = await hashTree(currentOutput)
  await writeQaConfig(configPath, { ...baseConfig, sessionId: "slaughter-unsafe" })
  await observeBlockedRun("slaughter-unsafe", async () => {
    await page.getByRole("button", { name: /^(라벨 검증 및 수정|다시 시도)$/u }).click()
  })
  const unsafeAlert = page.getByRole("alert").filter({ hasText: labels[0] })
  await unsafeAlert.waitFor()
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 })
    await unsafeAlert.scrollIntoViewIfNeeded()
    assertQa(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
      `Unsafe block overflow at ${width}px`,
    )
    await page.screenshot({ path: path.join(evidenceDirectory, `unsafe-${width}.png`) })
  }
  assertQa(activeHistories() === acceptedBefore, "Unsafe label advanced DB history")
  assertQa(
    JSON.stringify(await hashTree(currentOutput)) === JSON.stringify(unsafeBefore),
    "Unsafe label publication changed output",
  )
  assertQa(
    JSON.stringify(await hashTree(fixture.labelFolder)) === JSON.stringify(originals),
    "Original label bytes changed",
  )
  await writeJson(path.join(evidenceDirectory, "report.json"), {
    activeHistories: JSON.parse(activeHistories()),
    scenarios: [
      "initial-latest-xlsx",
      "newer-manual",
      "individual-and-restart",
      "newer-xlsx",
      "old-xlsx-retains-database",
      "older-app-correction-retains-database",
      "equal-dates-blocked",
      "overlap-blocked",
      "provider-unavailable-blocked",
      "unsafe-byte-change-blocked",
    ],
    screenshots: await assertPngs(evidenceDirectory),
    status: "PASS",
  })
  console.log(`Latest-slaughter real Electron QA PASS: ${evidenceDirectory}`)
} catch (error) {
  await writeJson(path.join(evidenceDirectory, "report.json"), {
    error: error instanceof Error ? error.stack : String(error),
    status: "FAIL",
  })
  throw error
} finally {
  const childProcess = desktopApp?.process()
  try {
    await desktopApp?.close()
  } finally {
    await cleanupFixture(fixture)
    const cleaned = !(await exists(fixture.root)) && !(await exists(fixture.userDataDirectory))
    assertQa(cleaned, "QA fixture cleanup failed")
    assertQa(
      childProcess === undefined ||
        childProcess.exitCode !== null ||
        childProcess.signalCode !== null,
      "Electron process did not exit",
    )
    await writeJson(path.join(evidenceDirectory, "cleanup-receipt.json"), {
      electronClosed: true,
      fixturesRemoved: cleaned,
    })
  }
}
