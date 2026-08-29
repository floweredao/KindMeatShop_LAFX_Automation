/// <reference lib="dom" />

import { readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import { createAppStateStore } from "../electron/app-state-store.ts"
import {
  createLedgerCloser,
  openProvenanceLedger,
  provenanceBackupPath,
} from "../electron/provenance-ledger.ts"
import { labelKeyFor, workspaceIdFor } from "../electron/provenance-validation-observations.ts"
import { failCorrection } from "./provenance-workflow-defect.ts"
import { assertPngs, readActions, writeJson } from "./provenance-workflow-evidence.ts"
import {
  assertQa,
  canonical,
  cleanupFixture,
  createQaFixture,
  exists,
  hashTree,
  launchQa,
  type QaConfig,
  writeQaConfig,
} from "./provenance-workflow-support.ts"

const embeddedHistory = "951089200145"
const xlsxHistory = "915047900063"
const adoptedHistory = "002123456789"
const label = "돼지고기/수입삼겹살(구이용)500g.lafx"

export async function runHappyScenario(
  evidenceDirectory: string,
  bridgePath: string,
): Promise<Readonly<Record<string, unknown>>> {
  const fixture = await createQaFixture({
    embeddedHistory,
    labels: [label],
    productText: "원본상품",
    xlsxHistory,
  })
  const configPath = path.join(fixture.userDataDirectory, "qa-config.json")
  const actionLogFile = path.join(evidenceDirectory, "action-log.json")
  const releaseFile = path.join(fixture.userDataDirectory, "release-gateway")
  const baseConfig: QaConfig = {
    actionLogFile,
    archiveDirectory: fixture.archiveDirectory,
    gatewayMode: "ready",
    gatewayReleaseFile: null,
    individualLabelPath: path.join(fixture.labelFolder, ...label.split("/")),
    inventoryWorkbook: fixture.inventoryWorkbook,
    labelFolder: fixture.labelFolder,
    ledgerPath: fixture.ledgerPath,
    manufacturingDate: "2026-09-01",
    outputDirectory: fixture.outputDirectory,
    sessionId: "c001-normal",
    slaughterStartDate: "2026-08-29",
    stateFile: fixture.stateFile,
  }
  const sourceHashesBefore = await hashTree(fixture.labelFolder)
  let desktopApp: Awaited<ReturnType<typeof launchQa>>["app"] | undefined
  let report: Readonly<Record<string, unknown>> = {}
  let stagingEntries: readonly string[] = []
  try {
    await writeQaConfig(configPath, baseConfig)
    let launched = await launchQa({
      bridgePath,
      configPath,
      userDataDirectory: fixture.userDataDirectory,
    })
    desktopApp = launched.app
    let page = launched.page
    await page.setViewportSize({ height: 800, width: 1280 })
    assertQa((await page.getByRole("dialog").count()) === 0, "C001 opened a dialog before run")
    await page.getByRole("button", { name: "라벨 검증 및 수정" }).click()
    await page.getByRole("status", { name: "라벨 수정 완료" }).waitFor()
    assertQa((await page.getByRole("dialog").count()) === 0, "C001 normal run opened a dialog")
    await page.screenshot({ path: path.join(evidenceDirectory, "zero-click-completion.png") })
    const initialState = await createAppStateStore(fixture.stateFile).read()
    const initialResult = initialState.completionHistory[0]?.result
    assertQa(initialResult !== undefined, "C001 normal result was not persisted")
    assertQa(initialResult.historySources[0]?.source === "xlsx", "C001 normal run did not use XLSX")

    await page.getByRole("button", { name: "새 라벨 수정 시작" }).click()
    await page.getByRole("button", { name: "개별 라벨 수정" }).click()
    await page.getByRole("button", { name: "개별 라벨 선택" }).click()
    await page.getByRole("button", { name: "현장 이력번호 정정" }).click()
    const correctionDialog = page.getByRole("dialog", { name: "현장 이력번호 정정" })
    await correctionDialog.waitFor()
    assertQa(
      (await correctionDialog.getByLabel("정정할 라벨").inputValue()) === label,
      "C001 individual label was not preselected",
    )
    assertQa(
      await correctionDialog
        .getByLabel("새 이력번호")
        .evaluate((input) => input === document.activeElement),
      "C001 scanner field did not receive focus",
    )
    await correctionDialog.screenshot({
      path: path.join(evidenceDirectory, "correction-entry.png"),
    })
    await writeQaConfig(configPath, {
      ...baseConfig,
      gatewayReleaseFile: releaseFile,
      sessionId: "c001-correction",
    })
    await correctionDialog.getByLabel("새 이력번호").fill(adoptedHistory)
    await correctionDialog.getByLabel("새 이력번호").press("Enter")
    const pendingButton = correctionDialog.getByRole("button", { name: "정정 검증 중입니다" })
    await pendingButton.waitFor()
    assertQa(await pendingButton.isDisabled(), "C001 correction pending control was enabled")
    await correctionDialog.screenshot({
      path: path.join(evidenceDirectory, "correction-pending.png"),
    })
    await writeFile(releaseFile, "release\n", "utf8")
    const correctionAlert = correctionDialog.getByRole("alert")
    const correctionOutcome = await Promise.race([
      page
        .getByRole("status", { name: "라벨 수정 완료" })
        .waitFor()
        .then(() => "completed" as const),
      correctionAlert.waitFor().then(() => "blocked" as const),
    ])
    if (correctionOutcome === "blocked") {
      await failCorrection({
        actionLogFile,
        alertText: await correctionAlert.textContent(),
        evidenceDirectory,
        page,
      })
    }
    assertQa((await page.getByRole("dialog").count()) === 0, "C001 showed a confirmation modal")
    assertQa((await page.getByText(/확인할까요/u).count()) === 0, "C001 showed confirmation copy")
    await page.screenshot({ path: path.join(evidenceDirectory, "correction-completion.png") })
    const correctedState = await createAppStateStore(fixture.stateFile).read()
    const correctedResult = correctedState.completionHistory[0]?.result
    const correctedOutput = correctedResult?.outputPath
    assertQa(correctedOutput !== null && correctedOutput !== undefined, "Missing correction output")
    const correctedBytes = await readFile(path.join(correctedOutput, ...label.split("/")))
    assertQa(
      String(locateLafxHistoryNumber(correctedBytes)) === adoptedHistory,
      "Corrected output parser did not find adopted history",
    )
    assertQa(
      correctedResult?.historySources[0]?.source === "adoption",
      "Correction was not reported as an adoption",
    )

    await desktopApp.close()
    desktopApp = undefined
    await writeQaConfig(configPath, {
      ...baseConfig,
      manufacturingDate: "2026-09-02",
      sessionId: "c001-retained-next-day",
    })
    launched = await launchQa({
      bridgePath,
      configPath,
      userDataDirectory: fixture.userDataDirectory,
    })
    desktopApp = launched.app
    page = launched.page
    await page.setViewportSize({ height: 800, width: 1280 })
    assertQa((await page.getByRole("dialog").count()) === 0, "C001 relaunch prompted before run")
    await page.getByRole("button", { name: "라벨 검증 및 수정" }).click()
    await page.getByRole("status", { name: "라벨 수정 완료" }).waitFor()
    assertQa((await page.getByRole("dialog").count()) === 0, "C001 retained adoption prompted")
    const retainedCount = await page
      .getByText("앱 정정·직원 확인 반영", { exact: true })
      .evaluate((term) => term.nextElementSibling?.textContent ?? "")
    assertQa(retainedCount === "1", "Retained adoption summary was not one")
    await page.locator(".work-summary").screenshot({
      path: path.join(evidenceDirectory, "retained-summary.png"),
    })
    const retainedState = await createAppStateStore(fixture.stateFile).read()
    const retainedResult = retainedState.completionHistory[0]?.result
    const retainedOutput = retainedResult?.outputPath
    assertQa(retainedOutput !== null && retainedOutput !== undefined, "Missing retained output")
    const retainedBytes = await readFile(path.join(retainedOutput, ...label.split("/")))
    assertQa(
      String(locateLafxHistoryNumber(retainedBytes)) === adoptedHistory,
      "Next-day output parser did not retain adopted history",
    )
    assertQa(
      retainedResult?.historySources[0]?.source === "adoption",
      "Next-day output did not report adoption source",
    )
    await desktopApp.close()
    desktopApp = undefined

    const ledgerOpen = await openProvenanceLedger({ databasePath: fixture.ledgerPath })
    assertQa(ledgerOpen.kind === "ready", "C001 ledger did not reopen")
    const closeLedger = createLedgerCloser(ledgerOpen.ledger)
    const originalRoot = await canonical(fixture.labelFolder)
    const workspaceId = workspaceIdFor(originalRoot)
    const adoption = ledgerOpen.ledger.getActiveAdoption(workspaceId, labelKeyFor(label))
    const ledgerFacts = ledgerOpen.ledger.runtimeFacts()
    closeLedger()
    closeLedger()
    assertQa(adoption?.adoptedHistoryNumber === adoptedHistory, "Ledger adoption was not retained")
    assertQa(adoption.source === "app_recorded", "Ledger adoption source was not app_recorded")
    const sourceHashesAfter = await hashTree(fixture.labelFolder)
    assertQa(
      JSON.stringify(sourceHashesAfter) === JSON.stringify(sourceHashesBefore),
      "C001 original hashes changed",
    )
    stagingEntries = (await readdir(fixture.userDataDirectory)).filter((entry) =>
      entry.startsWith(".label-overlay-"),
    )
    assertQa(stagingEntries.length === 0, "C001 staging overlays were retained")
    const actions = await readActions(actionLogFile)
    report = {
      actions: actions.length,
      adoptedHistory,
      adoptionPersistedAcrossRelaunch: true,
      adoptionSource: adoption.source,
      correctionOutputParsed: true,
      ledgerBackupPresent: await exists(provenanceBackupPath(fixture.ledgerPath)),
      ledgerFacts,
      noConfirmationModal: true,
      normalZeroDialog: true,
      originalsUnchanged: true,
      retainedOutputParsed: true,
      retainedSource: retainedResult?.historySources[0]?.source,
      status: "PASS",
    }
    await writeJson(path.join(evidenceDirectory, "report.json"), report)
    await assertPngs(evidenceDirectory)
    return report
  } finally {
    await desktopApp?.close()
    const cleanup = {
      electronClosed: true,
      portsOpened: [],
      stagingEntries,
      tempFixtureRemoved: true,
      tempUserDataRemoved: true,
    }
    await cleanupFixture(fixture)
    await writeJson(path.join(evidenceDirectory, "cleanup-receipt.json"), cleanup)
  }
}
