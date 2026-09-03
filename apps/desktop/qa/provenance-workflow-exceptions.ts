/// <reference lib="dom" />

import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import { createAppStateStore } from "../electron/app-state-store.ts"
import { createLedgerCloser, openProvenanceLedger } from "../electron/provenance-ledger.ts"
import { assertPngs, readActions, writeJson } from "./provenance-workflow-evidence.ts"
import { eventCount, verifyReviewDialog } from "./provenance-workflow-review.ts"
import {
  assertQa,
  cleanupFixture,
  createCurrentRoot,
  createQaFixture,
  hashTree,
  launchQa,
  type QaConfig,
  replaceUtf16,
  seedCurrentRoot,
  writeQaConfig,
} from "./provenance-workflow-support.ts"

const embeddedHistory = "951089200145"
const xlsxHistory = "915047900063"
const externalHistory = "912009700435"
const changedDuringReviewHistory = "002123456789"
const productText = "원본상품"
const labels = [
  "돼지고기/매우 긴 한글 경로와 공백을 포함한 첫 번째 현장 폴더/수입삼겹살(구이용)500g.lafx",
  "돼지고기/매우 긴 한글 경로와 공백을 포함한 두 번째 현장 폴더/수입삼겹살(구이용)600g.lafx",
  "돼지고기/매우 긴 한글 경로와 공백을 포함한 세 번째 현장 폴더/수입삼겹살(구이용)700g.lafx",
  "돼지고기/매우 긴 한글 경로와 공백을 포함한 네 번째 현장 폴더/수입삼겹살(구이용)800g.lafx",
] as const

async function latestOutput(stateFile: string): Promise<string> {
  const state = await createAppStateStore(stateFile).read()
  const output = state.completionHistory[0]?.result.outputPath
  assertQa(output !== null && output !== undefined, "Expected a persisted current output")
  return output
}

export async function runExceptionScenario(
  evidenceDirectory: string,
  bridgePath: string,
): Promise<Readonly<Record<string, unknown>>> {
  const options = { embeddedHistory, labels, productText, xlsxHistory }
  const fixture = await createQaFixture(options)
  const seededCurrent = await createCurrentRoot(fixture, options)
  await seedCurrentRoot(fixture.stateFile, seededCurrent)
  const configPath = path.join(fixture.userDataDirectory, "qa-config.json")
  const actionLogFile = path.join(evidenceDirectory, "action-log.json")
  const config: QaConfig = {
    actionLogFile,
    archiveDirectory: fixture.archiveDirectory,
    gatewayMode: "ready",
    gatewayReleaseFile: null,
    individualLabelPath: path.join(fixture.labelFolder, ...labels[0].split("/")),
    inventoryWorkbook: fixture.inventoryWorkbook,
    labelFolder: fixture.labelFolder,
    ledgerPath: fixture.ledgerPath,
    manufacturingDate: "2026-09-01",
    outputDirectory: fixture.outputDirectory,
    sessionId: "c002-external-match",
    slaughterStartDate: "2026-08-29",
    stateFile: fixture.stateFile,
  }
  const originalsBefore = await hashTree(fixture.labelFolder)
  let desktopApp: Awaited<ReturnType<typeof launchQa>>["app"] | undefined
  let stagingEntries: readonly string[] = []
  try {
    await writeQaConfig(configPath, config)
    const launched = await launchQa({
      bridgePath,
      configPath,
      userDataDirectory: fixture.userDataDirectory,
    })
    desktopApp = launched.app
    const page = launched.page
    await page.setViewportSize({ height: 800, width: 1280 })
    await page.getByRole("button", { name: "라벨 검증 및 수정" }).click()
    await page.getByRole("status", { name: "라벨 수정 완료" }).waitFor()
    assertQa((await page.getByRole("dialog").count()) === 0, "Matching external edit prompted")
    await page.screenshot({ path: path.join(evidenceDirectory, "external-match-auto.png") })
    let currentOutput = await latestOutput(fixture.stateFile)
    for (const label of labels) {
      await replaceUtf16(
        path.join(currentOutput, ...label.split("/")),
        xlsxHistory,
        externalHistory,
      )
    }

    await writeQaConfig(configPath, { ...config, sessionId: "c002-review" })
    await page.getByRole("button", { name: "새 라벨 수정 시작" }).click()
    await page.getByRole("button", { name: "라벨 검증 및 수정" }).click()
    const firstReviewedPath = await verifyReviewDialog({
      evidenceDirectory,
      externalHistory,
      itemCount: labels.length,
      page,
      xlsxHistory,
    })
    const dialog = page.getByRole("dialog", { name: `이력번호 선택 필요 · ${labels.length}개` })
    await replaceUtf16(
      path.join(currentOutput, ...firstReviewedPath.split("/")),
      externalHistory,
      changedDuringReviewHistory,
    )
    const beforeStale = await readActions(actionLogFile)
    await dialog.getByRole("button", { name: "선택한 번호로 계속" }).click()
    await dialog.getByRole("alert").waitFor()
    assertQa(
      (await dialog.getByRole("alert").textContent())?.includes("원본이 변경되어") === true,
      "Stale review did not refresh with an alert",
    )
    const afterStale = await readActions(actionLogFile)
    assertQa(
      eventCount(afterStale, "review-submit") - eventCount(beforeStale, "review-submit") === 1,
      "Stale batch submitted more than once",
    )
    assertQa(
      eventCount(afterStale, "run-start") - eventCount(beforeStale, "run-start") === 1,
      "Stale rejection did not rerun exactly once",
    )

    const beforeAccepted = await readActions(actionLogFile)
    await dialog.getByRole("button", { name: "선택한 번호로 계속" }).click()
    await page.getByRole("status", { name: "라벨 수정 완료" }).waitFor()
    const afterAccepted = await readActions(actionLogFile)
    assertQa(
      eventCount(afterAccepted, "review-submit") - eventCount(beforeAccepted, "review-submit") ===
        1,
      "Accepted batch submitted more than once",
    )
    assertQa(
      eventCount(afterAccepted, "run-start") - eventCount(beforeAccepted, "run-start") === 1,
      "Accepted batch did not rerun exactly once",
    )
    currentOutput = await latestOutput(fixture.stateFile)
    const reviewedResult = (await createAppStateStore(fixture.stateFile).read())
      .completionHistory[0]?.result
    assertQa(
      reviewedResult?.historySources.every((source) => source.source === "adoption") === true,
      "Accepted review did not publish adoption sources",
    )
    for (const label of labels) {
      const bytes = await readFile(path.join(currentOutput, ...label.split("/")))
      assertQa(
        String(locateLafxHistoryNumber(bytes)) === xlsxHistory,
        `Reviewed output parser found the wrong history: ${label}`,
      )
    }

    await page.getByRole("button", { name: "새 라벨 수정 시작" }).click()
    await replaceUtf16(path.join(currentOutput, ...labels[0].split("/")), productText, "변조문구")
    const outputBeforeUnsafe = await hashTree(currentOutput)
    const completedBeforeBlocks = eventCount(afterAccepted, "run-result")
    await writeQaConfig(configPath, { ...config, sessionId: "c002-unsafe-rewrite" })
    await page.getByRole("button", { name: "라벨 검증 및 수정" }).click()
    const unsafeAlert = page.getByRole("alert").filter({ hasText: labels[0] })
    await unsafeAlert.waitFor()
    assertQa((await unsafeAlert.locator("svg").count()) > 0, "Unsafe block relied on color alone")
    assertQa(
      (await unsafeAlert.getByRole("listitem").count()) === 2,
      "Unsafe block did not show both recovery paths",
    )
    for (const viewport of [
      { fileName: "blocked-unsafe-rewrite.png", height: 800, width: 1280 },
      { fileName: "blocked-unsafe-rewrite-mid.png", height: 800, width: 768 },
      { fileName: "blocked-unsafe-rewrite-narrow.png", height: 720, width: 375 },
    ]) {
      await page.setViewportSize({ height: viewport.height, width: viewport.width })
      await unsafeAlert.scrollIntoViewIfNeeded()
      assertQa(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
        `Unsafe block overflowed at ${viewport.width}px`,
      )
      await page.screenshot({ path: path.join(evidenceDirectory, viewport.fileName) })
    }
    await page.setViewportSize({ height: 800, width: 1280 })
    assertQa(
      JSON.stringify(await hashTree(currentOutput)) === JSON.stringify(outputBeforeUnsafe),
      "Unsafe block mutated or published output",
    )

    await writeQaConfig(configPath, {
      ...config,
      gatewayMode: "unavailable",
      sessionId: "c002-provider-failure",
    })
    await page.getByRole("button", { name: "다시 시도" }).click()
    const providerMessage = page.getByText(
      "이번 작업에 필요한 이력 조회 API 연결을 확인할 수 없습니다.",
    )
    await providerMessage.waitFor()
    const providerAlert = providerMessage.locator("..")
    assertQa(
      (await providerAlert.locator("svg").count()) > 0,
      "Provider block relied on color alone",
    )
    await providerMessage.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(evidenceDirectory, "blocked-provider-failure.png") })
    assertQa(
      JSON.stringify(await hashTree(currentOutput)) === JSON.stringify(outputBeforeUnsafe),
      "Provider block mutated or published output",
    )
    const originalsAfter = await hashTree(fixture.labelFolder)
    assertQa(
      JSON.stringify(originalsAfter) === JSON.stringify(originalsBefore),
      "C002 original hashes changed",
    )
    const finalActions = await readActions(actionLogFile)
    const blockedResults = finalActions.filter(
      (action) => action.event === "run-result" && Reflect.get(action.detail, "kind") === "blocked",
    )
    assertQa(blockedResults.length >= 2, "C002 did not record both blocking results")
    assertQa(
      eventCount(finalActions, "run-result") === completedBeforeBlocks + 2,
      "Blocked runs had unexpected publication reruns",
    )

    await desktopApp.close()
    desktopApp = undefined
    const ledgerOpen = await openProvenanceLedger({ databasePath: fixture.ledgerPath })
    assertQa(ledgerOpen.kind === "ready", "C002 ledger did not reopen")
    const ledgerFacts = ledgerOpen.ledger.runtimeFacts()
    const closeLedger = createLedgerCloser(ledgerOpen.ledger)
    closeLedger()
    closeLedger()
    stagingEntries = (await readdir(fixture.userDataDirectory)).filter((entry) =>
      entry.startsWith(".label-overlay-"),
    )
    assertQa(stagingEntries.length === 0, "C002 staging overlays were retained")
    const report = {
      acceptedBatchSubmits: 1,
      acceptedReruns: 1,
      blockedProviderFailure: true,
      blockedUnsafeRewrite: true,
      externalMatchAutoRun: true,
      ledgerFacts,
      originalHashesUnchanged: true,
      outputBytesParsed: true,
      reviewItemCount: labels.length,
      staleAcceptanceRejectedAndRefreshed: true,
      staleBatchSubmits: 1,
      staleReruns: 1,
      status: "PASS",
    }
    await writeJson(path.join(evidenceDirectory, "report.json"), report)
    await assertPngs(evidenceDirectory)
    return report
  } finally {
    await desktopApp?.close()
    await cleanupFixture(fixture)
    await writeJson(path.join(evidenceDirectory, "cleanup-receipt.json"), {
      electronClosed: true,
      portsOpened: [],
      stagingEntries,
      tempFixtureRemoved: true,
      tempUserDataRemoved: true,
    })
  }
}
