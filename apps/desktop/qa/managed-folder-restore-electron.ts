import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { scanLabelFolder } from "../../../src/label-inventory.ts"
import type { DesktopLabelBackupList } from "../electron/contracts.ts"
import {
  captureManagedQa,
  cleanupManagedQa,
  configureManagedQa,
  createManagedQaFixture,
  launchManagedQa,
  managedQaSnapshot,
  selectManagedQaPaths,
} from "./managed-workflow-support.ts"
import { assertQa } from "./provenance-workflow-support.ts"

const evidence = path.resolve(".omo/evidence/managed-workflow/folder-restore")
await mkdir(evidence, { recursive: true })
const base = await createManagedQaFixture()
const labelFolder = path.join(base.root, "폴더 복원 시험")
const deletedFolder = path.join(labelFolder, "복원할 폴더")
await mkdir(deletedFolder, { recursive: true })
const restoredPath = path.join(deletedFolder, base.imported.fileName)
const neighborPath = path.join(labelFolder, base.domestic.fileName)
await copyFile(base.imported.absolutePath, restoredPath)
await copyFile(base.domestic.absolutePath, neighborPath)
const scanned = await scanLabelFolder(labelFolder)
assertQa(scanned.ok, "Actual copied two-label fixture must scan")
const imported = scanned.labels.find((label) => label.absolutePath === restoredPath)
const domestic = scanned.labels.find((label) => label.absolutePath === neighborPath)
assertQa(imported !== undefined && domestic !== undefined, "Copied labels missing")
const fixture = { ...base, labelFolder, labels: scanned.labels, imported, domestic }
const expected = await readFile(restoredPath)
const neighbor = await readFile(neighborPath)
await selectManagedQaPaths(fixture, restoredPath, [])
let desktop: Awaited<ReturnType<typeof launchManagedQa>> | undefined
const verifiedScopes: string[] = []
let passed = false
try {
  desktop = await launchManagedQa(fixture)
  await configureManagedQa(desktop.page)
  await desktop.page.getByRole("button", { name: "개별 라벨 수정", exact: true }).click()
  await desktop.page.getByRole("region", { name: "수정할 개별 라벨" }).getByRole("button").click()
  await desktop.page.getByRole("button", { name: "라벨 검증 및 수정", exact: true }).click()
  await desktop.page
    .locator('.completed-results:not([data-empty]) [aria-label="검증 처리 수"]')
    .waitFor({ timeout: 120_000 })
  const completed = (await managedQaSnapshot(desktop.page)).completionHistory?.[0]
  assertQa(completed?.result.editedCount === 1, "Actual individual overwrite did not finish")
  const initialBackups = await desktop.page.evaluate<DesktopLabelBackupList>(
    "window.kindMeatDesktop.listLabelBackups()",
  )
  assertQa(initialBackups.kind === "ready", "Missing backup list")
  const backupId = initialBackups.backups.find((backup) => backup.reason === "validation")?.backupId
  assertQa(backupId !== undefined, "Missing pre-validation backup")

  for (const scope of ["label", "folder"] as const) {
    await rm(deletedFolder, { recursive: true })
    await desktop.page.getByRole("button", { name: "설정", exact: true }).click()
    const listing = await desktop.page.evaluate<DesktopLabelBackupList>(
      "window.kindMeatDesktop.listLabelBackups()",
    )
    assertQa(listing.kind === "ready", "Backup list unavailable after folder deletion")
    const index = listing.backups.findIndex((backup) => backup.backupId === backupId)
    assertQa(index >= 0, "Pre-validation backup disappeared")
    await desktop.page.getByRole("button", { name: "복원 선택", exact: true }).nth(index).click()
    const dialog = desktop.page.getByRole("dialog", { name: "라벨 백업 복원" })
    if (scope === "label")
      await dialog.getByRole("combobox", { name: "복원 범위" }).selectOption(imported.relativePath)
    await dialog.getByRole("button", { name: "복원", exact: true }).click()
    await dialog.waitFor({ state: "hidden", timeout: 60_000 })
    assertQa(expected.equals(await readFile(restoredPath)), `${scope}: wrong restored bytes`)
    assertQa(neighbor.equals(await readFile(neighborPath)), `${scope}: neighbor changed`)
    await captureManagedQa(desktop.page, evidence, `${scope}-restored`)
    await desktop.app.close()
    desktop = undefined
    desktop = await launchManagedQa(fixture)
    const reopened = await managedQaSnapshot(desktop.page)
    assertQa(reopened.settings.labelFolder === labelFolder, `${scope}: restart lost the folder`)
    const afterRestart = await desktop.page.evaluate<DesktopLabelBackupList>(
      "window.kindMeatDesktop.listLabelBackups()",
    )
    assertQa(afterRestart.kind === "ready", `${scope}: recovery blocked after restarting`)
    assertQa(
      expected.equals(await readFile(restoredPath)),
      `${scope}: restart changed restored file`,
    )
    verifiedScopes.push(scope)
  }
  passed = true
  console.log("FOLDER_RESTORE_QA_PASS: label and folder scope, exact bytes, neighbor, restart")
} catch (error) {
  if (desktop !== undefined) await captureManagedQa(desktop.page, evidence, "failure")
  throw error
} finally {
  await desktop?.app.close()
  await writeFile(
    path.join(evidence, "results.json"),
    JSON.stringify(
      { passed, verifiedScopes, actualStoreCopies: true, fixtureRoot: passed ? null : base.root },
      null,
      2,
    ),
  )
  if (passed) await cleanupManagedQa(base)
}
