// @vitest-environment node

import { readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, expect, test } from "vitest"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import { makeEditableLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import {
  allPaths,
  domesticHistory,
  domesticPath,
  importedHistory,
  importedPath,
  inventoryRows,
  newerImportedHistory,
  novelImportedHistory,
  selectionFixture,
} from "./provenance-selection-support.ts"

let setup: Awaited<ReturnType<typeof selectionFixture>> | undefined
afterEach(async () => {
  await setup?.cleanup()
  setup = undefined
})

test("alternating individual publications and reopen preserve prior label knowledge", {
  timeout: 60_000,
}, async () => {
  // Given
  setup = await selectionFixture()
  const s = setup
  s.allowImport()
  await s.inventory([
    inventoryRows[0],
    ["수입 돼지고기", "수입삼겹살", "독일", newerImportedHistory],
  ])
  expect(await s.run(s.individual(importedPath))).toMatchObject({
    kind: "completed",
    modifiedFiles: [importedPath],
  })
  const prior = s.knowledge(importedPath)
  expect(prior.field?.historyNumber).toBe(newerImportedHistory)
  await s.inventory(inventoryRows)
  // When
  const partial = await s.run(s.individual())
  await s.reopen()
  const carried = s.knowledge(importedPath)
  const resumed = await s.run(s.individual(importedPath))
  // Then
  expect(partial).toMatchObject({ kind: "completed", modifiedFiles: [domesticPath] })
  expect(carried).toEqual(prior)
  expect(resumed).toMatchObject({ kind: "completed", modifiedFiles: [importedPath] })
  if (resumed.kind !== "completed" || resumed.outputPath === null)
    throw new Error(JSON.stringify(resumed))
  expect(
    String(locateLafxHistoryNumber(await readFile(join(resumed.outputPath, importedPath)))),
  ).toBe(newerImportedHistory)
})

test.each(["publication", "no_output", "all_excluded"] as const)(
  "%s does not advance unselected current history or reset accepted state",
  { timeout: 60_000 },
  async (kind) => {
    // Given
    setup = await selectionFixture()
    const s = setup
    s.allowImport()
    expect(await s.run(s.bulk([]))).toMatchObject({ kind: "completed" })
    const prior = s.knowledge(importedPath)
    expect(prior.field?.historyNumber).toBe(importedHistory)
    await s.current(importedPath, makeEditableLafxTestFixture(novelImportedHistory))
    if (kind === "no_output") s.periods.clear()
    s.gateway.lookupSlaughterPeriod.mockClear()
    // When
    const result = await s.run(kind === "all_excluded" ? s.bulk(allPaths) : s.individual())
    await s.reopen()
    // Then
    expect(result).toMatchObject({
      kind: "completed",
      ...(kind === "publication" ? {} : { outputPath: null }),
    })
    expect(s.knowledge(importedPath)).toEqual(prior)
    expect(
      s.gateway.lookupSlaughterPeriod.mock.calls.every(
        ([number]) => String(number) !== novelImportedHistory,
      ),
    ).toBe(true)
  },
)

test.each(["changed", "removed"] as const)(
  "an unselected original %s since a committed baseline blocks",
  async (kind) => {
    // Given
    setup = await selectionFixture()
    const s = setup
    s.allowImport()
    expect(await s.run(s.individual())).toMatchObject({ kind: "completed" })
    if (kind === "changed")
      await writeFile(
        join(s.fixture.labelFolder, importedPath),
        makeEditableLafxTestFixture(novelImportedHistory),
      )
    else await rm(join(s.fixture.labelFolder, importedPath))
    // When
    const result = await s.run(s.individual())
    // Then
    expect(result).toMatchObject({
      kind: "blocked",
      reason: kind === "changed" ? "source_race" : "membership_mismatch",
    })
  },
)

test("a first empty run preserves complete originals without inventing future label knowledge", {
  timeout: 60_000,
}, async () => {
  // Given
  setup = await selectionFixture()
  const s = setup
  s.allowImport()
  expect(await s.run(s.bulk(allPaths))).toMatchObject({ kind: "completed", outputPath: null })
  const originals = s
    .ledger()
    .getActiveBaseline(s.workspaceId)
    ?.observations.filter((item) => item.role === "original")
  expect(originals?.map((item) => item.relativePath).sort()).toEqual([...allPaths].sort())
  await s.reopen()
  // When
  const imported = await s.run(s.individual(importedPath))
  const domestic = await s.run(s.individual())
  // Then
  expect(imported).toMatchObject({ kind: "completed", modifiedFiles: [importedPath] })
  expect(domestic).toMatchObject({ kind: "completed", modifiedFiles: [domesticPath] })
})

test("unselected legacy field-only history survives a later publication", {
  timeout: 60_000,
}, async () => {
  // Given: no output_actual or adoption exists, so latest history comes from field_current.
  setup = await selectionFixture()
  const s = setup
  s.allowImport()
  s.periods.clear()
  await s.current(importedPath, makeEditableLafxTestFixture(importedHistory))
  expect(await s.run(s.bulk([]))).toMatchObject({ kind: "completed", outputPath: null })
  const prior = s.knowledge(importedPath)
  expect(prior.latest?.historyNumber).toBe(importedHistory)
  expect(prior.adoption).toBeNull()
  s.periods.set(domesticHistory, "2026-08-25")
  await s.current(importedPath, makeEditableLafxTestFixture(novelImportedHistory))
  // When
  const result = await s.run(s.individual())
  await s.reopen()
  // Then
  expect(result).toMatchObject({ kind: "completed", modifiedFiles: [domesticPath] })
  expect(s.knowledge(importedPath)).toEqual(prior)
})
