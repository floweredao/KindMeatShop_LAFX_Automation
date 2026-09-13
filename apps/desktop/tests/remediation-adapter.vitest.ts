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

test("adapter returns verified tie choices and revalidates exact token before publishing", async () => {
  const { settings, dependencies } = await setup(
    [
      ["수입 돼지고기", "수입삼겹살", "독일", historyA],
      ["수입 돼지고기", "수입삼겹살", "독일", historyB],
    ],
    [labelA],
  )
  const request = { mode: "individual" as const, labelPath: join(settings.labelFolder, labelA) }
  const prompt = await runDesktopValidation(settings, request, dependencies)
  expect(prompt.kind).toBe("history_choice_required")
  if (prompt.kind !== "history_choice_required" || prompt.items[0] === undefined)
    throw new Error(JSON.stringify(prompt))
  const item = prompt.items[0]
  expect(new Set(item.candidateHistoryNumbers)).toEqual(new Set([historyA, historyB]))
  expect(item.options.map((option) => option.slaughterStartDate)).toEqual([
    "2026-09-01",
    "2026-09-01",
  ])
  const { options: _options, ...token } = item
  const stale = await runDesktopValidation(
    settings,
    {
      ...request,
      historyChoices: [
        { ...token, historyNumber: historyA, candidateHistoryNumbers: [historyA, "912009700435"] },
      ],
    },
    { ...dependencies, sessionId: randomUUID() },
  )
  expect(stale.kind).toBe("history_choice_required")
  // Choose the existing label history; a tie choice never overrides unrelated current history.
  const applied = await runDesktopValidation(
    settings,
    { ...request, historyChoices: [{ ...token, historyNumber: historyA }] },
    { ...dependencies, sessionId: randomUUID() },
  )
  expect(applied.kind).toBe("completed")
  if (applied.kind !== "completed" || applied.outputPath === null)
    throw new Error(JSON.stringify(applied))
  expect(String(locateLafxHistoryNumber(await readFile(join(applied.outputPath, labelA))))).toBe(
    historyA,
  )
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
