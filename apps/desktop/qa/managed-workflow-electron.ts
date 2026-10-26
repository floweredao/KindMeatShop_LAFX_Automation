import { createHash } from "node:crypto"
import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { z } from "zod"
import { locateLafxDateFields } from "../../../src/lafx-editable-fields.ts"
import type {
  DesktopCompletedValidationResult,
  DesktopLabelBackupList,
} from "../electron/contracts.ts"
import {
  captureManagedQa,
  cleanupManagedQa,
  configureManagedQa,
  createManagedQaFixture,
  launchManagedQa,
  managedQaSnapshot,
  selectManagedQaPaths,
  verifyManagedQaBytes,
} from "./managed-workflow-support.ts"
import { assertQa, hashTree } from "./provenance-workflow-support.ts"

const evidenceDirectory = path.resolve(process.argv[2] ?? ".omo/evidence/managed-workflow/live")
await mkdir(evidenceDirectory, { recursive: true })
const fixture = await createManagedQaFixture()
const healthPath = process.argv[3]
const health =
  healthPath === undefined
    ? null
    : z
        .object({
          workbookSha256: z.string(),
          blockedLabelPaths: z.array(z.string()).max(512),
        })
        .parse(JSON.parse(await readFile(healthPath, "utf8")))
const verifiedUnavailablePaths = health?.blockedLabelPaths ?? []
if (health !== null)
  assertQa(
    createHash("sha256")
      .update(await readFile(fixture.inventoryWorkbook))
      .digest("hex") === health.workbookSha256,
    "Corpus audit used another workbook",
  )
assertQa(
  verifiedUnavailablePaths.every((relativePath) =>
    fixture.labels.some((label) => label.relativePath === relativePath),
  ),
  "Corpus audit exclusions do not belong to the actual fixture",
)
const cases: { readonly name: string; readonly facts: Readonly<Record<string, unknown>> }[] = []
let desktop: Awaited<ReturnType<typeof launchManagedQa>> | undefined
let passed = false

async function startNewRun(page: Page): Promise<void> {
  const button = page.getByRole("button", { name: "새 라벨 수정 시작", exact: true })
  if (await button.isVisible()) await button.click()
}

async function runCompleted(page: Page): Promise<DesktopCompletedValidationResult> {
  const previous = (await managedQaSnapshot(page)).completionHistory?.[0]?.id
  await Promise.all([
    page
      .locator(
        '.completed-results:not([data-empty]) [aria-label="검증 처리 수"], .validation-workbench .inline-alert[data-tone="error"], dialog[open]',
      )
      .first()
      .waitFor({ timeout: 300_000 }),
    page.getByRole("button", { name: /^(라벨 검증 및 수정|다시 시도)$/u }).click(),
  ])
  const snapshot = await managedQaSnapshot(page)
  const completion = snapshot.completionHistory?.[0]
  if (completion === undefined || completion.id === previous) {
    const guidance = await page
      .locator('.inline-alert[data-tone="error"], dialog[open]')
      .allTextContents()
    throw new Error(
      `UI validation did not complete: ${guidance.join(" ").replace(/\d{10,}/gu, "[history]")}`,
    )
  }
  assertQa(completion.result.outputPath === fixture.labelFolder, "Result was not the active folder")
  return completion.result
}

async function individual(page: Page, labelPath: string) {
  await selectManagedQaPaths(fixture, labelPath, [])
  await page.getByRole("button", { name: "개별 라벨 수정", exact: true }).click()
  await startNewRun(page)
  await page.getByRole("region", { name: "수정할 개별 라벨" }).getByRole("button").click()
  return runCompleted(page)
}

try {
  desktop = await launchManagedQa(fixture)
  await configureManagedQa(desktop.page)
  cases.push({ name: "real-settings-and-official-provider-readiness", facts: { providers: 2 } })
  await captureManagedQa(desktop.page, evidenceDirectory, "settings")
  const initial = await hashTree(fixture.labelFolder)
  const importedBefore = await readFile(fixture.imported.absolutePath)
  const importedResult = await individual(desktop.page, fixture.imported.absolutePath)
  assertQa(
    importedResult.modifiedFiles.length === 1 &&
      importedResult.modifiedFiles[0] === fixture.imported.relativePath,
    "Imported individual operation changed the wrong selection",
  )
  const afterImported = await hashTree(fixture.labelFolder)
  assertQa(
    Object.entries(initial).every(
      ([name, hash]) => name === fixture.imported.relativePath || afterImported[name] === hash,
    ),
    "Individual overwrite changed an unselected file",
  )
  const dates = locateLafxDateFields(await readFile(fixture.imported.absolutePath))
  assertQa(dates !== null, "Overwritten label has unreadable date fields")
  cases.push({
    name: "imported-individual-same-path-overwrite",
    facts: {
      changed: importedResult.editedCount,
      unchangedOtherLabels: fixture.labels.length - 1,
      manufacturingDate: dates.manufacturingDate.content.value,
      expiry: dates.practicalExpiry.content.value,
    },
  })
  await captureManagedQa(desktop.page, evidenceDirectory, "imported-complete")

  await desktop.page.getByRole("button", { name: "설정", exact: true }).click()
  const firstBackups = await desktop.page.evaluate<DesktopLabelBackupList>(
    "window.kindMeatDesktop.listLabelBackups()",
  )
  assertQa(firstBackups.kind === "ready" && firstBackups.backups.length > 0, "No pre-change backup")
  const firstBackupId = firstBackups.backups[0]?.backupId
  assertQa(firstBackupId !== undefined, "Missing initial backup identity")

  const domesticResult = await individual(desktop.page, fixture.domestic.absolutePath)
  assertQa(domesticResult.editedCount === 1, "Embedded domestic history did not publish")
  const domesticAfter = await readFile(fixture.domestic.absolutePath)
  cases.push({
    name: "xlsx-unregistered-domestic-label-without-forced-link",
    facts: {
      changed: domesticResult.editedCount,
      dialogCount: await desktop.page.getByRole("dialog").count(),
    },
  })
  await captureManagedQa(desktop.page, evidenceDirectory, "domestic-complete")

  // Staff replace the label folder with a fresh copy at the same path while the app is open.
  await cp(fixture.labelFolder, `${fixture.labelFolder}-copy`, { recursive: true })
  await rm(fixture.labelFolder, { recursive: true })
  await rename(`${fixture.labelFolder}-copy`, fixture.labelFolder)
  const replacedResult = await individual(desktop.page, fixture.domestic.absolutePath)
  cases.push({
    name: "label-folder-replaced-at-same-path-continues",
    facts: { kind: replacedResult.kind, failed: replacedResult.failedFiles.length },
  })
  await captureManagedQa(desktop.page, evidenceDirectory, "replaced-folder-complete")

  await desktop.page.getByRole("button", { name: "설정", exact: true }).click()
  await desktop.page
    .getByRole("combobox", { name: "연결할 라벨" })
    .selectOption(fixture.imported.relativePath)
  await desktop.page.getByRole("button", { name: "엑셀 상품 연결", exact: true }).click()
  await desktop.page
    .getByRole("dialog", { name: "상품 연결 확인" })
    .getByRole("button", { name: "취소", exact: true })
    .click()
  assertQa(
    (await desktop.page
      .locator('[data-source="meatwatch_import"][data-mode="connected"]')
      .count()) === 1 &&
      (await desktop.page
        .locator('[data-source="mtrace_domestic"][data-mode="connected"]')
        .count()) === 1,
    "Cancelling optional linking lost provider readiness",
  )
  cases.push({
    name: "optional-product-link-cancel-retains-readiness",
    facts: { providersReady: 2 },
  })
  await desktop.page.getByRole("button", { name: "엑셀 상품 연결", exact: true }).click()
  const mappingDialog = desktop.page.getByRole("dialog", { name: "상품 연결 확인" })
  await mappingDialog.getByRole("searchbox").fill("LA갈비")
  const exactProduct = mappingDialog.getByRole("button", { name: / LA갈비 선택$/u })
  await exactProduct.waitFor({ state: "visible" })
  assertQa(
    (await exactProduct.count()) === 1,
    "Imported label must have one matching product choice",
  )
  await exactProduct.click()
  await mappingDialog.waitFor({ state: "hidden" })
  await desktop.page.getByRole("button", { name: "연결 변경", exact: true }).click()
  await desktop.page
    .getByRole("dialog", { name: "상품 연결 확인" })
    .getByRole("button", { name: "취소", exact: true })
    .click()
  assertQa(
    (await desktop.page
      .locator('[data-source="meatwatch_import"][data-mode="connected"]')
      .count()) === 1 &&
      (await desktop.page
        .locator('[data-source="mtrace_domestic"][data-mode="connected"]')
        .count()) === 1,
    "Saving a product link followed by cancellation lost settled readiness",
  )
  cases.push({
    name: "save-product-link-then-cancel-without-stuck-checking",
    facts: { providersReady: 2 },
  })

  const backups = await desktop.page.evaluate<DesktopLabelBackupList>(
    "window.kindMeatDesktop.listLabelBackups()",
  )
  assertQa(backups.kind === "ready", "Backup list unavailable")
  const backupIndex = backups.backups.findIndex((backup) => backup.backupId === firstBackupId)
  assertQa(backupIndex >= 0, "Initial backup disappeared")
  await desktop.page
    .getByRole("button", { name: "복원 선택", exact: true })
    .nth(backupIndex)
    .click()
  const restoreDialog = desktop.page.getByRole("dialog", { name: "라벨 백업 복원" })
  await restoreDialog
    .getByRole("combobox", { name: "복원 범위" })
    .selectOption(fixture.imported.relativePath)
  await captureManagedQa(desktop.page, evidenceDirectory, "restore-confirmation")
  await restoreDialog.getByRole("button", { name: "복원", exact: true }).click()
  await restoreDialog.waitFor({ state: "hidden", timeout: 60_000 })
  assertQa(
    importedBefore.equals(await readFile(fixture.imported.absolutePath)),
    "Single-label restore did not restore exact pre-change bytes",
  )
  assertQa(
    domesticAfter.equals(await readFile(fixture.domestic.absolutePath)),
    "Single-label restore rewound another label",
  )
  cases.push({
    name: "scoped-backup-restore",
    facts: { exactPreimage: true, otherLabelPreserved: true },
  })
  await captureManagedQa(desktop.page, evidenceDirectory, "restored")
  const excludedForBulk = [...new Set([fixture.domestic.relativePath, ...verifiedUnavailablePaths])]
  await selectManagedQaPaths(
    fixture,
    fixture.imported.absolutePath,
    excludedForBulk.map((relativePath) =>
      path.join(fixture.labelFolder, ...relativePath.split("/")),
    ),
  )
  await desktop.page.getByRole("button", { name: "예외 파일 선택", exact: true }).click()
  await desktop.page
    .getByRole("list", { name: "예외 파일 목록" })
    .getByText(fixture.domestic.relativePath, { exact: true })
    .waitFor()
  const exclusions = (await managedQaSnapshot(desktop.page)).workspace
  assertQa(
    exclusions?.kind === "ready" &&
      exclusions.exclusions.some((entry) => entry.relativePath === fixture.domestic.relativePath),
    "Exclusion was not persisted",
  )
  cases.push({
    name: "save-automatic-exclusion",
    facts: { excluded: excludedForBulk.length, officialDataUnavailable: verifiedUnavailablePaths },
  })

  await desktop.app.close()
  desktop = undefined
  desktop = await launchManagedQa(fixture)
  const restarted = await managedQaSnapshot(desktop.page)
  assertQa(restarted.settings.labelFolder === fixture.labelFolder, "Restart lost active folder")
  assertQa((restarted.completionHistory?.length ?? 0) >= 2, "Restart lost completion history")
  assertQa(
    restarted.workspace?.kind === "ready" &&
      restarted.workspace.exclusions.some(
        (entry) => entry.relativePath === fixture.domestic.relativePath,
      ),
    "Restart lost the saved exclusion",
  )
  cases.push({ name: "restart-retains-active-folder-and-history", facts: { preserved: true } })
  await startNewRun(desktop.page)
  await desktop.page.getByRole("button", { name: "전체 라벨 수정", exact: true }).click()
  const beforeBulk = await hashTree(fixture.labelFolder)
  const bulk = await runCompleted(desktop.page)
  const afterBulk = await hashTree(fixture.labelFolder)
  assertQa(
    excludedForBulk.every((relativePath) => beforeBulk[relativePath] === afterBulk[relativePath]),
    "Bulk overwrite changed an explicitly excluded label",
  )
  assertQa(
    domesticAfter.equals(await readFile(fixture.domestic.absolutePath)),
    "Bulk overwrite changed an excluded label",
  )
  cases.push({
    name: "entire-real-store-bulk",
    facts: {
      labels: fixture.labels.length,
      changed: bulk.editedCount,
      failed: bulk.failedFiles.map(({ relativePath, reason }) => ({ relativePath, reason })),
      excluded: bulk.excludedLabelPaths?.length ?? 0,
    },
  })
  await captureManagedQa(desktop.page, evidenceDirectory, "bulk-complete")
  await verifyManagedQaBytes(fixture)
  passed = true
  console.log(`MANAGED_QA_PASS: ${cases.length} real Electron workflow cases`)
} catch (error) {
  if (desktop !== undefined) {
    await captureManagedQa(desktop.page, evidenceDirectory, "failure")
    await writeFile(
      path.join(evidenceDirectory, "failure-ui.json"),
      JSON.stringify(
        {
          buttons: await desktop.page.getByRole("button").allTextContents(),
          alerts: (await desktop.page.getByRole("alert").allTextContents()).map((text) =>
            text.replace(/\d{10,}/gu, "[history]"),
          ),
        },
        null,
        2,
      ),
    )
  }
  throw error
} finally {
  await desktop?.app.close()
  const originalsPreserved =
    JSON.stringify(Object.entries(await hashTree(fixture.sourceRoot)).sort()) ===
    JSON.stringify(Object.entries(fixture.originals).sort())
  await writeFile(
    path.join(evidenceDirectory, "results.json"),
    JSON.stringify(
      {
        passed,
        cases,
        platform: process.platform,
        nativePickerResponseControlled: true,
        productionValidationAndProviders: true,
        officialDataUnavailablePaths: verifiedUnavailablePaths,
        originalsPreserved,
        fixtureRoot: passed ? null : fixture.root,
      },
      null,
      2,
    ),
  )
  assertQa(originalsPreserved, "Actual store originals changed")
  if (passed) await cleanupManagedQa(fixture)
}
