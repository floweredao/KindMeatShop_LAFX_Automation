import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Temporal } from "@js-temporal/polyfill"
import ExcelJS from "exceljs"
import {
  createRoutedHistoryGateway,
  type RoutedHistoryGateway,
} from "../../../src/history-provider-routing.ts"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import type { MeatWatchGateway, MeatWatchLookupError } from "../../../src/meatwatch-gateway.ts"
import { runValidationSession } from "../../../src/validation-session.ts"
import { makeEditableLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import { createSessionFixture, removeSessionFixture } from "../../../tests/session-test-support.ts"
import { openProvenanceLedger } from "../electron/provenance-ledger.ts"
import {
  type ProvenanceReadySession,
  prepareProvenanceValidation,
} from "../electron/provenance-validation.ts"
import { labelKeyFor } from "../electron/provenance-validation-observations.ts"

export const histories = {
  original: "951089200145",
  xlsx: "915047900063",
  current: "912009700435",
  correction: "002123456789",
} as const
export const labelPath = "돼지고기/수입삼겹살(구이용)500g.lafx"
export const secondaryPath = "돼지고기/보조/수입삼겹살(구이용)500g.lafx"
export const manufacturingDate = Temporal.PlainDate.from("2026-09-01")

export async function latestFixture() {
  const fixture = await createSessionFixture(
    [["수입 돼지고기", "수입삼겹살", "독일", histories.xlsx]],
    [labelPath, secondaryPath],
    histories.original,
  )
  const userData = await mkdtemp(join(tmpdir(), "latest-history-"))
  const databasePath = join(userData, "provenance.sqlite3")
  const opened = await openProvenanceLedger({ databasePath })
  if (opened.kind !== "ready") throw new Error(opened.kind)
  let ledger = opened.ledger
  let currentRoot: string | null = null
  const periods = new Map<string, readonly [string, string | null]>([
    [histories.original, ["2026-08-20", null]],
    [histories.xlsx, ["2026-08-25", null]],
    [histories.current, ["2026-08-29", null]],
    [histories.correction, ["2026-08-30", null]],
  ])
  const failures = new Map<string, MeatWatchLookupError>()
  const lookups: string[] = []
  let beforeLookup: (() => Promise<void>) | undefined
  const provider: MeatWatchGateway = {
    checkConnection: async () => ({ kind: "connected" }),
    lookupSlaughterPeriod: async (number) => {
      const key = String(number)
      lookups.push(key)
      await beforeLookup?.()
      const error = failures.get(key)
      if (error !== undefined) return { ok: false, error }
      const period = periods.get(key)
      return period === undefined
        ? { ok: false, error: { kind: "unknown_record" } }
        : {
            ok: true,
            slaughterPeriod: {
              startDate: Temporal.PlainDate.from(period[0]),
              endDate: period[1] === null ? null : Temporal.PlainDate.from(period[1]),
            },
          }
    },
  }
  const gateway = createRoutedHistoryGateway({
    meatWatchImport: provider,
    mtraceDomestic: provider,
  })
  const api = {
    fixture,
    periods,
    failures,
    lookups,
    provider,
    ledger: () => ledger,
    currentRoot: () => currentRoot,
    beforeLookup: (hook: () => Promise<void>) => {
      beforeLookup = hook
    },
    prepare: (correction?: string, historyGateway: RoutedHistoryGateway = gateway) =>
      prepareProvenanceValidation({
        ledger,
        roots: {
          currentRoot,
          originalRoot: fixture.labelFolder,
          outputRoot: fixture.outputDirectory,
          stagingParentPath: userData,
        },
        runId: randomUUID(),
        sources: {
          historyGateway,
          inventoryWorkbook: fixture.inventoryWorkbook,
          ...(correction === undefined
            ? {}
            : { appCorrections: new Map([[labelPath, correction]]) }),
        },
      }),
    current: async (number: string) => {
      currentRoot ??= join(fixture.root, "current")
      const target = join(currentRoot, labelPath)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, makeEditableLafxTestFixture(number))
    },
    xlsx: async (number: string) => {
      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet("이력번호")
      sheet.addRow(["품목", "상품명", "원산지", "이력번호"])
      sheet.addRow(["수입 돼지고기", "수입삼겹살", "독일", number])
      await workbook.xlsx.writeFile(fixture.inventoryWorkbook)
    },
    adoption: (workspaceId: string, relativePath = labelPath) =>
      ledger.getActiveAdoption(workspaceId, labelKeyFor(relativePath)),
    legacyWithoutAdoptions: async () => {
      ledger.close()
      const database = new DatabaseSync(databasePath)
      try {
        database.exec("DELETE FROM history_adoptions")
      } finally {
        database.close()
      }
      const reopened = await openProvenanceLedger({ databasePath })
      if (reopened.kind !== "ready") throw new Error(reopened.kind)
      ledger = reopened.ledger
    },
    publish: async (prepared: ProvenanceReadySession, individual?: string) => {
      const result = await runValidationSession(
        {
          inventoryWorkbook: fixture.inventoryWorkbook,
          labelFolder: prepared.labelFolder,
          manufacturingDate,
          outputDirectory: fixture.outputDirectory,
          sessionId: randomUUID(),
          ...(individual === undefined
            ? {}
            : {
                selection: {
                  kind: "individual",
                  labelPath: join(prepared.labelFolder, individual),
                } as const,
              }),
        },
        {
          effectiveHistories: prepared.effectiveHistories,
          historyGateway: prepared.historyGateway,
          observeOutputPhase: prepared.observeOutputPhase,
          verifyExternalSources: prepared.verifyExternalSources,
        },
      )
      if (!result.ok) {
        await prepared.settle({ kind: "failed" })
        await prepared.cleanup()
        return result
      }
      if (result.output?.currentPath != null) {
        currentRoot = result.output.currentPath
        const settlement = await prepared.settle({ kind: "published", currentPath: currentRoot })
        if (settlement.kind !== "committed") throw new Error(JSON.stringify(settlement))
      } else await prepared.settle({ kind: "no_output" })
      await prepared.cleanup()
      return result
    },
    outputHistory: async (relativePath = labelPath) =>
      String(locateLafxHistoryNumber(await readFile(join(currentRoot ?? "", relativePath)))),
    restart: async () => {
      ledger.close()
      const restarted = await openProvenanceLedger({ databasePath })
      if (restarted.kind !== "ready") throw new Error(restarted.kind)
      ledger = restarted.ledger
    },
    cleanup: async () => {
      ledger.close()
      await removeSessionFixture(fixture)
      await rm(userData, { recursive: true, force: true })
    },
  }
  return api
}
