// @vitest-environment node
import { randomUUID } from "node:crypto"
import { mkdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { afterEach, expect, test } from "vitest"
import type { RoutedHistoryGateway } from "../../../src/history-provider-routing.ts"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import { createSessionFixture, removeSessionFixture } from "../../../tests/session-test-support.ts"
import type { DesktopSettings } from "../electron/contracts.ts"
import { openProvenanceLedger, type ProvenanceLedger } from "../electron/provenance-ledger.ts"
import { runDesktopValidation } from "../electron/validation-adapter.ts"

const historyA = "951089200145"
const historyB = "915047900063"
const labelA = "돼지고기/수입삼겹살500g.lafx"
const labelB = "돼지고기/수입목살500g.lafx"
let fixture: Awaited<ReturnType<typeof createSessionFixture>> | null = null
let ledger: ProvenanceLedger | null = null
afterEach(async () => {
  ledger?.close()
  ledger = null
  if (fixture !== null) await removeSessionFixture(fixture)
  fixture = null
})
const gateway: RoutedHistoryGateway = {
  checkConnections: async () => ({ ok: true }),
  lookupSlaughterPeriod: async () => ({
    ok: true,
    slaughterPeriod: { startDate: Temporal.PlainDate.from("2026-09-01"), endDate: null },
  }),
}
async function setup(
  rows: readonly (readonly [string, string, string, string | null])[],
  paths: string[],
) {
  fixture = await createSessionFixture(rows, paths, historyA)
  const stagingParentPath = join(fixture.root, "staging")
  await mkdir(stagingParentPath)
  const opened = await openProvenanceLedger({ databasePath: join(fixture.root, "ledger.sqlite3") })
  if (opened.kind !== "ready") throw new Error(opened.kind)
  ledger = opened.ledger
  const settings: DesktopSettings = {
    archiveDirectory: "",
    inventoryWorkbook: fixture.inventoryWorkbook,
    labelFolder: fixture.labelFolder,
    meatWatchSystemId: "",
    openAtLogin: false,
    outputDirectory: fixture.outputDirectory,
  }
  return {
    settings,
    dependencies: {
      historyGateway: gateway,
      manufacturingDate: Temporal.PlainDate.from("2026-09-13"),
      provenance: { currentRoot: null, ledger, stagingParentPath },
      sessionId: randomUUID(),
    },
  }
}

test("adapter writes a verified tied history without asking", async () => {
  // Given: two XLSX histories with the same slaughter date (2026-10-29 owner decision).
  const { settings, dependencies } = await setup(
    [
      ["수입 돼지고기", "수입삼겹살", "독일", historyA],
      ["수입 돼지고기", "수입삼겹살", "독일", historyB],
    ],
    [labelA],
  )
  const request = { mode: "individual" as const, labelPath: join(settings.labelFolder, labelA) }
  // When
  const result = await runDesktopValidation(settings, request, dependencies)
  // Then
  if (result.kind !== "completed" || result.outputPath === null)
    throw new Error(JSON.stringify(result))
  const written = String(locateLafxHistoryNumber(await readFile(join(result.outputPath, labelA))))
  expect([historyA, historyB]).toContain(written)
})

test("desktop adapter accumulates same-day individual files and removes excluded ready membership", async () => {
  const { settings, dependencies } = await setup(
    [
      ["수입 돼지고기", "수입삼겹살", "독일", historyA],
      ["수입 돼지고기", "수입목살", "독일", historyA],
    ],
    [labelA, labelB],
  )
  const run = (path: string, excludedRelativePaths: string[] = [], day = "2026-09-13") =>
    runDesktopValidation(
      settings,
      { mode: "individual", labelPath: join(settings.labelFolder, path) },
      {
        ...dependencies,
        excludedRelativePaths,
        manufacturingDate: Temporal.PlainDate.from(day),
        sessionId: randomUUID(),
      },
    )
  const a = await run(labelA)
  const b = await run(labelB)
  expect(a.kind).toBe("completed")
  expect(b.kind).toBe("completed")
  if (a.kind !== "completed" || b.kind !== "completed") throw new Error(JSON.stringify({ a, b }))
  expect(a.outputPath).toBe(b.outputPath)
  expect(new Set(b.readyFiles)).toEqual(new Set([labelA, labelB]))
  const excluded = await run(labelB, [labelA])
  expect(excluded.kind === "completed" ? excluded.readyFiles : excluded).toEqual([labelB])
  const nextDay = await run(labelA, [], "2026-09-14")
  expect(nextDay.kind === "completed" ? nextDay.readyFiles : nextDay).toEqual([labelA])
})
