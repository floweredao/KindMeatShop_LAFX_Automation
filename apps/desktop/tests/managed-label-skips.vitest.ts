// @vitest-environment node

import { randomUUID } from "node:crypto"
import { chmod, readFile, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { expect, test } from "vitest"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import type { ProductMappingBinding } from "../../../src/product-mapping.ts"
import { makeEditableLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import type { DesktopValidationRequest, DesktopValidationResult } from "../electron/contracts.ts"
import { runDesktopValidation } from "../electron/validation-adapter.ts"
import {
  allPaths,
  domesticHistory,
  domesticPath,
  importedHistory,
  importedPath,
  selectionFixture,
} from "./provenance-selection-support.ts"

type Fixture = Awaited<ReturnType<typeof selectionFixture>>

const newerDomesticHistory = "002123456790"
const olderDomesticHistory = "002123456788"

function bulk(fixture: Fixture, paths: readonly string[]): DesktopValidationRequest {
  return {
    mode: "bulk",
    listedLabelFolder: fixture.fixture.labelFolder,
    listedLabelPaths: paths,
    excludedLabelPaths: [],
  }
}

async function managedRun(
  fixture: Fixture,
  request: DesktopValidationRequest,
  day: string,
  mappingBindings: readonly ProductMappingBinding[] = [],
): Promise<DesktopValidationResult> {
  return runDesktopValidation(fixture.settings, request, {
    historyGateway: fixture.gateway,
    manufacturingDate: Temporal.PlainDate.from(day),
    sessionId: randomUUID(),
    mappingBindings,
    provenance: {
      currentRoot: null,
      ledger: fixture.ledger(),
      stagingParentPath: fixture.input().stagingParentPath,
    },
    managed: {
      dataRoot: join(fixture.fixture.root, "managed"),
      appStatePath: join(fixture.fixture.root, "app-state.json"),
    },
  })
}

function completed(result: DesktopValidationResult) {
  if (result.kind !== "completed") throw new Error(JSON.stringify(result))
  return result
}

async function enrolledFixture(): Promise<Fixture> {
  const fixture = await selectionFixture()
  fixture.allowImport()
  completed(await managedRun(fixture, bulk(fixture, allPaths), "2026-09-01"))
  return fixture
}

const label = (fixture: Fixture, relativePath: string) =>
  join(fixture.fixture.labelFolder, relativePath)

test("a manually redesigned label is skipped by name while the other labels are patched", async () => {
  // Given: staff changed printed text outside the editable fields of one label.
  const fixture = await enrolledFixture()
  const edited = makeEditableLafxTestFixture(domesticHistory, "소비기한:제조일로부터 7개월")
  await writeFile(label(fixture, domesticPath), edited)
  const importedBefore = await readFile(label(fixture, importedPath))
  try {
    // When
    const result = completed(await managedRun(fixture, bulk(fixture, allPaths), "2026-09-02"))
    // Then
    expect(result.failedFiles).toContainEqual(
      expect.objectContaining({ relativePath: domesticPath, reason: "label_content_changed" }),
    )
    expect(result.modifiedFiles).toEqual([importedPath])
    expect(await readFile(label(fixture, domesticPath))).toEqual(edited)
    expect(await readFile(label(fixture, importedPath))).not.toEqual(importedBefore)
  } finally {
    await fixture.cleanup()
  }
})

test("a label file added after registration is skipped by name and the rest are patched", async () => {
  // Given
  const fixture = await enrolledFixture()
  const addedPath = "소고기/한우안심500g.lafx"
  const added = makeEditableLafxTestFixture(domesticHistory)
  await writeFile(label(fixture, addedPath), added)
  try {
    // When
    const result = completed(
      await managedRun(fixture, bulk(fixture, [...allPaths, addedPath]), "2026-09-02"),
    )
    // Then
    expect(result.failedFiles).toContainEqual(
      expect.objectContaining({ relativePath: addedPath, reason: "label_not_registered" }),
    )
    expect([...result.modifiedFiles].sort()).toEqual([...allPaths].sort())
    expect(await readFile(label(fixture, addedPath))).toEqual(added)
  } finally {
    await fixture.cleanup()
  }
})

test("a label file deleted by staff stays deleted and the remaining labels are patched", async () => {
  // Given
  const fixture = await enrolledFixture()
  await rm(label(fixture, importedPath))
  try {
    // When
    const result = completed(await managedRun(fixture, bulk(fixture, [domesticPath]), "2026-09-02"))
    // Then
    expect(result.failedFiles).toContainEqual(
      expect.objectContaining({ relativePath: importedPath, reason: "label_deleted" }),
    )
    expect(result.modifiedFiles).toEqual([domesticPath])
    await expect(stat(label(fixture, importedPath))).rejects.toThrow()
  } finally {
    await fixture.cleanup()
  }
})

test("linking an already processed label to a renamed XLSX product adopts the linked history", async () => {
  // Given: the label was first processed from its own printed number.
  const fixture = await selectionFixture()
  fixture.allowImport()
  fixture.periods.set(newerDomesticHistory, "2026-08-28")
  await fixture.inventory([
    ["수입 돼지고기", "수입삼겹살", "독일", importedHistory],
    ["소고기", "꽃등심", "국내산", newerDomesticHistory],
  ])
  completed(await managedRun(fixture, bulk(fixture, allPaths), "2026-09-01"))
  const binding: ProductMappingBinding = {
    mode: "explicit_product_link",
    workspaceId: fixture.workspaceId,
    label: { partName: "한우등심", relativePath: domesticPath, species: "beef" },
    target: { category: "소고기", origin: "국내산", productName: "꽃등심" },
  }
  try {
    // When
    const result = completed(
      await managedRun(fixture, bulk(fixture, allPaths), "2026-09-02", [binding]),
    )
    // Then
    expect(result.modifiedFiles).toContain(domesticPath)
    expect(String(locateLafxHistoryNumber(await readFile(label(fixture, domesticPath))))).toBe(
      newerDomesticHistory,
    )
  } finally {
    await fixture.cleanup()
  }
})

test("one history number that the provider cannot answer only skips its labels", async () => {
  // Given
  const fixture = await selectionFixture()
  fixture.allowImport()
  const answer = fixture.gateway.lookupSlaughterPeriod.getMockImplementation()
  fixture.gateway.lookupSlaughterPeriod.mockImplementation(async (number) =>
    String(number) === domesticHistory
      ? { ok: false, error: { kind: "malformed_response" } }
      : (answer?.(number) ?? { ok: false, error: { kind: "unknown_record" } }),
  )
  const domesticBefore = await readFile(label(fixture, domesticPath))
  try {
    // When
    const result = completed(await managedRun(fixture, bulk(fixture, allPaths), "2026-09-01"))
    // Then
    expect(result.failedFiles).toContainEqual(
      expect.objectContaining({
        relativePath: domesticPath,
        reason: "history_lookup_failed",
        historyNumber: domesticHistory,
      }),
    )
    expect(result.modifiedFiles).toEqual([importedPath])
    expect(await readFile(label(fixture, domesticPath))).toEqual(domesticBefore)
  } finally {
    await fixture.cleanup()
  }
})

test("an unconfigured MeatWatch only skips imported labels while Mtrace labels are patched", async () => {
  // Given: MeatWatch is not set up (no allowImport), Mtrace still connects.
  const fixture = await selectionFixture()
  const importedBefore = await readFile(label(fixture, importedPath))
  try {
    // When
    const result = completed(await managedRun(fixture, bulk(fixture, allPaths), "2026-09-01"))
    // Then
    expect(result.failedFiles).toContainEqual(
      expect.objectContaining({
        relativePath: importedPath,
        reason: "history_lookup_failed",
        provider: "meatwatch_import",
        historyNumber: importedHistory,
      }),
    )
    expect(result.modifiedFiles).toEqual([domesticPath])
    expect(await readFile(label(fixture, importedPath))).toEqual(importedBefore)
    expect(fixture.gateway.lookupSlaughterPeriod).not.toHaveBeenCalledWith(importedHistory)
  } finally {
    await fixture.cleanup()
  }
})

test("a hand-entered history number that belongs to another XLSX product is not adopted", async () => {
  // Given: 한우안심's newer number was typed into the 한우등심 label.
  const fixture = await selectionFixture()
  fixture.allowImport()
  fixture.periods.set(newerDomesticHistory, "2026-08-28")
  await fixture.inventory([
    ["소고기", "한우등심", "국내산", domesticHistory],
    ["수입 돼지고기", "수입삼겹살", "독일", importedHistory],
    ["소고기", "한우안심", "국내산", newerDomesticHistory],
  ])
  completed(await managedRun(fixture, bulk(fixture, allPaths), "2026-09-01"))
  const handEdited = makeEditableLafxTestFixture(newerDomesticHistory)
  await writeFile(label(fixture, domesticPath), handEdited)
  try {
    // When
    const result = completed(await managedRun(fixture, bulk(fixture, allPaths), "2026-09-02"))
    // Then
    expect(result.failedFiles).toContainEqual(
      expect.objectContaining({
        relativePath: domesticPath,
        reason: "history_number_other_product",
        historyNumber: newerDomesticHistory,
      }),
    )
    expect(await readFile(label(fixture, domesticPath))).toEqual(handEdited)
    expect(result.modifiedFiles).toEqual([importedPath])
  } finally {
    await fixture.cleanup()
  }
})

test("an older hand-entered history number is replaced and the replacement is reported", async () => {
  // Given
  const fixture = await enrolledFixture()
  fixture.periods.set(olderDomesticHistory, "2026-08-10")
  await writeFile(label(fixture, domesticPath), makeEditableLafxTestFixture(olderDomesticHistory))
  try {
    // When
    const result = completed(await managedRun(fixture, bulk(fixture, allPaths), "2026-09-02"))
    // Then
    expect(String(locateLafxHistoryNumber(await readFile(label(fixture, domesticPath))))).toBe(
      domesticHistory,
    )
    expect(result.historySources).toContainEqual(
      expect.objectContaining({
        relativePath: domesticPath,
        replacedManualHistoryNumber: olderDomesticHistory,
      }),
    )
  } finally {
    await fixture.cleanup()
  }
})

test("read-only labels are skipped and rewritten labels keep their file permissions", async () => {
  // Given
  const fixture = await enrolledFixture()
  await chmod(label(fixture, domesticPath), 0o444)
  await chmod(label(fixture, importedPath), 0o640)
  const importedMode = (await stat(label(fixture, importedPath))).mode
  const domesticBefore = await readFile(label(fixture, domesticPath))
  try {
    // When
    const result = completed(await managedRun(fixture, bulk(fixture, allPaths), "2026-09-02"))
    // Then
    expect(result.failedFiles).toContainEqual(
      expect.objectContaining({ relativePath: domesticPath, reason: "label_read_only" }),
    )
    expect(await readFile(label(fixture, domesticPath))).toEqual(domesticBefore)
    expect(result.modifiedFiles).toEqual([importedPath])
    expect((await stat(label(fixture, importedPath))).mode).toBe(importedMode)
  } finally {
    await chmod(label(fixture, domesticPath), 0o644)
    await fixture.cleanup()
  }
})
