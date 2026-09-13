// @vitest-environment node

import { readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, expect, test } from "vitest"
import { makeEditableLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import { acceptDesktopHistoryReviews } from "../electron/provenance-validation-desktop.ts"
import {
  allPaths,
  domesticHistory,
  domesticPath,
  expectEmptyReady,
  importedPath,
  inventoryRows,
  novelImportedHistory,
  selectionFixture,
} from "./provenance-selection-support.ts"

let setup: Awaited<ReturnType<typeof selectionFixture>> | undefined
afterEach(async () => {
  await setup?.cleanup()
  setup = undefined
})

test.each(["individual", "exclusions"] as const)(
  "scopes %s before provider preflight and lookups",
  async (mode) => {
    // Given
    setup = await selectionFixture()
    const s = setup
    const originalHashes = await s.fixture.sourceHashes()
    // When
    const result = await s.run(mode === "individual" ? s.individual() : s.bulk([importedPath]))
    // Then
    expect(result).toMatchObject({ kind: "completed", modifiedFiles: [domesticPath] })
    expect(s.gateway.checkConnections.mock.calls).toEqual([[["mtrace_domestic"]]])
    expect(s.gateway.lookupSlaughterPeriod.mock.calls.map(([number]) => String(number))).toEqual([
      domesticHistory,
    ])
    expect(await s.fixture.sourceHashes()).toEqual(originalHashes)
    expect(s.knowledge(importedPath)).toEqual({ adoption: null, latest: null, field: null })
  },
)

test("all excluded skips even unreadable XLSX and creates no history knowledge", async () => {
  // Given
  setup = await selectionFixture()
  const s = setup
  await rm(s.fixture.inventoryWorkbook)
  // When
  const result = await s.run(s.bulk(allPaths))
  // Then
  await expectEmptyReady(result)
  expect(s.gateway.checkConnections).not.toHaveBeenCalled()
  expect(s.gateway.lookupSlaughterPeriod).not.toHaveBeenCalled()
  expect(s.knowledge(importedPath)).toEqual({ adoption: null, latest: null, field: null })
  expect(s.knowledge(domesticPath)).toEqual({ adoption: null, latest: null, field: null })
})

test.each(["individual", "exclusions"] as const)(
  "%s ignores unselected mapping ambiguity",
  async (mode) => {
    // Given
    setup = await selectionFixture()
    const s = setup
    await s.inventory([
      ...inventoryRows,
      ["수입 돼지고기", "수입삼겹살", "미국", novelImportedHistory],
    ])
    // When
    const result = await s.run(mode === "individual" ? s.individual() : s.bulk([importedPath]))
    // Then
    expect(result).toMatchObject({ kind: "completed", modifiedFiles: [domesticPath] })
    expect(s.gateway.lookupSlaughterPeriod.mock.calls.map(([number]) => String(number))).toEqual([
      domesticHistory,
    ])
  },
)

test("unselected novel current history is neither queried nor adopted", async () => {
  // Given
  setup = await selectionFixture()
  const s = setup
  s.allowImport()
  await s.current(importedPath, makeEditableLafxTestFixture(novelImportedHistory))
  // When
  const result = await s.run(s.individual())
  // Then
  expect(result).toMatchObject({ kind: "completed", modifiedFiles: [domesticPath] })
  expect(s.gateway.lookupSlaughterPeriod.mock.calls.map(([number]) => String(number))).toEqual([
    domesticHistory,
  ])
  expect(s.knowledge(importedPath)).toEqual({ adoption: null, latest: null, field: null })
})

test.each(["individual", "listed", "excluded", "folder"] as const)(
  "rejects stale or invalid %s selection before API",
  async (kind) => {
    // Given
    setup = await selectionFixture()
    const s = setup
    const requests = {
      individual: s.individual("missing.lafx"),
      listed: {
        mode: "bulk",
        listedLabelFolder: s.fixture.labelFolder,
        listedLabelPaths: [domesticPath],
        excludedLabelPaths: [],
      },
      excluded: s.bulk(["missing.lafx"]),
      folder: {
        mode: "bulk",
        listedLabelFolder: s.fixture.root,
        listedLabelPaths: allPaths,
        excludedLabelPaths: [],
      },
    } as const
    const reasons = {
      individual: "individual_label_not_in_folder",
      listed: "label_inventory_changed",
      excluded: "excluded_label_not_in_folder",
      folder: "label_folder_changed",
    }
    // When
    const result = await s.run(requests[kind])
    // Then
    expect(result).toMatchObject({ kind: "blocked", reason: reasons[kind] })
    expect(s.gateway.checkConnections).not.toHaveBeenCalled()
    expect(s.gateway.lookupSlaughterPeriod).not.toHaveBeenCalled()
  },
)

test("unchanged unsupported original outside the selection is not tampering", async () => {
  // Given
  setup = await selectionFixture()
  const s = setup
  s.allowImport()
  await writeFile(
    join(s.fixture.labelFolder, importedPath),
    Buffer.from("unsupported synthetic original"),
  )
  // When
  const result = await s.run(s.individual())
  // Then
  expect(result).toMatchObject({ kind: "completed", modifiedFiles: [domesticPath] })
})

test.each([false, true])(
  "unsafe unselected current bytes block even with empty selection=%s",
  async (empty) => {
    // Given
    setup = await selectionFixture()
    const s = setup
    const original = await readFile(join(s.fixture.labelFolder, importedPath))
    await s.current(importedPath, Buffer.concat([original, Buffer.from("tampering")]))
    // When
    const result = await s.run(empty ? s.bulk(allPaths) : s.individual())
    // Then
    expect(result).toMatchObject({
      kind: "blocked",
      reason: "unsafe_byte_scope",
      issue: { relativePath: importedPath },
    })
  },
)

test("a lookup-time mutation of an unselected source prevents publication", async () => {
  // Given
  setup = await selectionFixture()
  const s = setup
  s.allowImport()
  s.beforeLookup(async () => {
    await writeFile(
      join(s.fixture.labelFolder, importedPath),
      makeEditableLafxTestFixture(novelImportedHistory),
    )
  })
  // When
  const result = await s.run(s.individual())
  // Then
  expect(result).toMatchObject({ kind: "blocked", reason: "source_changed" })
  expect(s.ledger().getActiveBaseline(s.workspaceId)).toBeNull()
})

test("legacy review acceptance rechecks only the token label's providers", async () => {
  // Given: a review token belongs to an enrolled workspace, never an unregistered root.
  setup = await selectionFixture()
  const s = setup
  expect(await s.run(s.individual())).toMatchObject({ kind: "completed" })
  s.gateway.checkConnections.mockClear()
  s.gateway.lookupSlaughterPeriod.mockClear()
  // When
  const result = await acceptDesktopHistoryReviews(s.input(), [
    {
      choice: "current",
      token: {
        candidateHistories: { current: domesticHistory, xlsx: domesticHistory },
        currentContentSha256: "a".repeat(64),
        productMappingKey: "synthetic",
        reason: "novel_external_conflict",
        relativePath: domesticPath,
        workspaceId: s.workspaceId,
      },
    },
  ])
  // Then
  expect(result).toMatchObject({ kind: "rejected", reason: "source_changed" })
  expect(s.gateway.checkConnections.mock.calls).toEqual([[["mtrace_domestic"]]])
  expect(s.gateway.lookupSlaughterPeriod.mock.calls.map(([number]) => String(number))).toEqual([
    domesticHistory,
  ])
})

test("a lookup-time mutation of an unselected source prevents a no-output commit", async () => {
  // Given
  setup = await selectionFixture()
  const s = setup
  s.periods.clear()
  s.beforeLookup(async () => {
    await writeFile(
      join(s.fixture.labelFolder, importedPath),
      makeEditableLafxTestFixture(novelImportedHistory),
    )
  })
  // When
  const result = await s.run(s.individual())
  // Then
  expect(result).toMatchObject({ kind: "blocked", reason: "source_changed" })
  expect(s.ledger().getActiveBaseline(s.workspaceId)).toBeNull()
})
