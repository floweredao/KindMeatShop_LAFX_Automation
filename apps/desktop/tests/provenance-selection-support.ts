import { randomUUID } from "node:crypto"
import { mkdir, realpath, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import ExcelJS from "exceljs"
import { expect, vi } from "vitest"
import type { RoutedHistoryGateway } from "../../../src/history-provider-routing.ts"
import { scanLabelFolder } from "../../../src/label-inventory.ts"
import { makeEditableLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import { createSessionFixture, removeSessionFixture } from "../../../tests/session-test-support.ts"
import type {
  DesktopSettings,
  DesktopValidationRequest,
  DesktopValidationResult,
} from "../electron/contracts.ts"
import { openProvenanceLedger } from "../electron/provenance-ledger.ts"
import { labelKeyFor, workspaceIdFor } from "../electron/provenance-validation-observations.ts"
import { runDesktopValidation } from "../electron/validation-adapter.ts"

export const domesticPath = "소고기/한우등심500g.lafx"
export const importedPath = "돼지고기/수입삼겹살500g.lafx"
export const allPaths = [domesticPath, importedPath]
export const domesticHistory = "002123456789"
export const importedHistory = "951089200145"
export const newerImportedHistory = "915047900063"
export const novelImportedHistory = "912009700435"
export const inventoryRows = [
  ["소고기", "한우등심", "국내산", domesticHistory],
  ["수입 돼지고기", "수입삼겹살", "독일", importedHistory],
] as const

export async function expectEmptyReady(result: DesktopValidationResult): Promise<void> {
  expect(result).toMatchObject({ kind: "completed", modifiedFiles: [] })
  if (result.kind !== "completed" || result.outputPath === null)
    throw new Error(JSON.stringify(result))
  expect(await scanLabelFolder(result.outputPath)).toMatchObject({
    ok: false,
    error: { kind: "no_label_files" },
  })
}

export async function selectionFixture() {
  const fixture = await createSessionFixture(inventoryRows, allPaths, importedHistory)
  await writeFile(
    join(fixture.labelFolder, domesticPath),
    makeEditableLafxTestFixture(domesticHistory),
  )
  const stagingParentPath = join(fixture.root, "staging")
  await mkdir(stagingParentPath)
  const databasePath = join(fixture.root, "ledger.sqlite3")
  const opened = await openProvenanceLedger({ databasePath })
  if (opened.kind !== "ready") throw new Error(opened.kind)
  let ledger = opened.ledger
  let currentRoot: string | null = null
  let importAvailable = false
  let beforeLookup: (() => Promise<void>) | undefined
  const periods = new Map([
    [domesticHistory, "2026-08-25"],
    [importedHistory, "2026-08-20"],
    [newerImportedHistory, "2026-08-26"],
    [novelImportedHistory, "2026-08-28"],
  ])
  const gateway = {
    checkConnections: vi.fn<RoutedHistoryGateway["checkConnections"]>(async (providers) =>
      !importAvailable && providers.includes("meatwatch_import")
        ? { ok: false, failures: [{ provider: "meatwatch_import", reason: "unconfigured" }] }
        : { ok: true },
    ),
    lookupSlaughterPeriod: vi.fn<RoutedHistoryGateway["lookupSlaughterPeriod"]>(async (number) => {
      await beforeLookup?.()
      const date = periods.get(String(number))
      return date === undefined
        ? { ok: false, error: { kind: "unknown_record" } }
        : { ok: true, slaughterPeriod: { startDate: Temporal.PlainDate.from(date), endDate: null } }
    }),
  }
  const settings: DesktopSettings = {
    ...fixture,
    archiveDirectory: "",
    meatWatchSystemId: "",
    mtraceServiceKey: "synthetic",
    openAtLogin: false,
  }
  const input = () => ({
    currentRoot,
    historyGateway: gateway,
    ledger,
    mappingBindings: [],
    settings,
    stagingParentPath,
  })
  const workspaceId = workspaceIdFor(await realpath(fixture.labelFolder))
  return {
    fixture,
    settings,
    gateway,
    input,
    periods,
    workspaceId,
    ledger: () => ledger,
    allowImport: () => {
      importAvailable = true
    },
    beforeLookup: (hook: () => Promise<void>) => {
      beforeLookup = hook
    },
    individual: (relativePath = domesticPath): DesktopValidationRequest => ({
      mode: "individual",
      labelPath: join(fixture.labelFolder, relativePath),
    }),
    bulk: (excludedLabelPaths: readonly string[]): DesktopValidationRequest => ({
      mode: "bulk",
      listedLabelFolder: fixture.labelFolder,
      listedLabelPaths: allPaths,
      excludedLabelPaths,
    }),
    run: async (request: DesktopValidationRequest) => {
      const result = await runDesktopValidation(settings, request, {
        historyGateway: gateway,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        provenance: { currentRoot, ledger, stagingParentPath },
        sessionId: randomUUID(),
      })
      if (result.kind === "completed")
        currentRoot = ledger.getWorkspace(workspaceId)?.currentRoot ?? null
      return result
    },
    current: async (relativePath: string, bytes: Buffer) => {
      currentRoot ??= join(fixture.root, "current")
      const target = join(currentRoot, relativePath)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, bytes)
    },
    inventory: async (rows: readonly (readonly string[])[]) => {
      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet("이력번호")
      sheet.addRow(["품목", "상품명", "원산지", "이력번호"])
      for (const row of rows) sheet.addRow([...row])
      await workbook.xlsx.writeFile(fixture.inventoryWorkbook)
    },
    knowledge: (relativePath: string) => {
      const key = labelKeyFor(relativePath)
      const field = ledger
        .getActiveBaseline(workspaceId)
        ?.observations.find((item) => item.labelKey === key && item.role === "field_current")
      return {
        adoption: ledger.getLatestAcceptedAdoption(workspaceId, key),
        latest: ledger.getLatestPublishedHistory(workspaceId, key),
        field:
          field === undefined
            ? null
            : {
                byteLength: field.byteLength,
                contentSha256: field.contentSha256,
                historyNumber: field.historyNumber,
                productMappingKey: field.productMappingKey,
                structuralFingerprint: field.structuralFingerprint,
              },
      }
    },
    reopen: async () => {
      ledger.close()
      const reopened = await openProvenanceLedger({ databasePath })
      if (reopened.kind !== "ready") throw new Error(reopened.kind)
      ledger = reopened.ledger
    },
    cleanup: async () => {
      ledger.close()
      await removeSessionFixture(fixture)
    },
  }
}
