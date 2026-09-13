import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { parseInventoryTable } from "../src/inventory-table.ts"
import { scanLabelFolder } from "../src/label-inventory.ts"
import { matchLabelsToInventory } from "../src/label-matching.ts"
import { labelSpecies } from "../src/label-species.ts"
import { createValidationPatchPlan } from "../src/validation-patch-planning.ts"
import { makeEditableLafxWithProductTextFixture } from "./lafx-test-fixture.ts"

const roots: string[] = []

test("a workbook cattle number cannot be written into a pig label", async () => {
  const label = await scannedLabel("돼지고기/목살500g.lafx", "제품명:돼지 목살", "112345678901")
  const inventory = parseInventoryTable([
    ["품목", "상품명", "원산지", "이력번호"],
    ["돼지고기", "목살", "국내산", "002123456789"],
  ])
  if (!inventory.ok) throw new Error("Invalid synthetic workbook")
  const matching = matchLabelsToInventory([label], inventory.rows)
  if (!matching.ok) throw new Error(JSON.stringify(matching.error))
  let calls = 0
  const result = await createValidationPatchPlan({
    historyGateway: {
      checkConnections: async () => {
        calls += 1
        return { ok: true }
      },
      lookupSlaughterPeriod: async () => {
        calls += 1
        return { ok: false, error: { kind: "unknown_record" } }
      },
    },
    manufacturingDate: Temporal.PlainDate.from("2026-09-11"),
    matching,
  })
  expect(result).toMatchObject({
    ok: false,
    error: { kind: "label_matching_failed", cause: { kind: "label_species_conflict" } },
  })
  expect(calls).toBe(0)
})

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true })
})

async function scannedLabel(relativePath: string, text: string, history: string) {
  const root = await mkdtemp(join(tmpdir(), "kindmeat-species-"))
  roots.push(root)
  const target = join(root, relativePath)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, makeEditableLafxWithProductTextFixture(text, history))
  const scanned = await scanLabelFolder(root)
  if (!scanned.ok) throw new Error(JSON.stringify(scanned.error))
  const label = scanned.labels[0]
  if (label === undefined) throw new Error("Missing synthetic label")
  return label
}

test("printed cattle and domestic history override a pork folder for matching", async () => {
  // Given
  const label = await scannedLabel(
    "돼지고기/냉장/한우 갈비살500g.lafx",
    "제품명:한우 갈비살\r\n원산지:국내산\r\n식육의등급및함량:한우/거세/1++",
    "002123456789",
  )
  const inventory = parseInventoryTable([
    ["품목", "상품명", "원산지", "이력번호"],
    ["소고기", "한우 갈비살", "국내산", "002123456789"],
    ["돼지고기", "한우 갈비살", "국내산", "112345678901"],
  ])
  if (!inventory.ok) throw new Error("Invalid synthetic workbook")

  // When
  const result = matchLabelsToInventory([label], inventory.rows)

  // Then
  expect(labelSpecies(label)).toBe("beef")
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  expect(result.matches.map((match) => String(match.inventory.category))).toEqual(["소고기"])
})

test("printed pig content overrides a cattle folder but never enables an imported-prefix alias", async () => {
  // Given
  const label = await scannedLabel(
    "소고기/냉장/목살500g.lafx",
    "제품명:돼지 목살\r\n원산지:국내산\r\n식육의종류및함량:돼지고기100%",
    "112345678901",
  )
  const inventory = parseInventoryTable([
    ["품목", "상품명", "원산지", "이력번호"],
    ["수입 돼지고기", "수입 목살", "칠레", "912009700435"],
  ])
  if (!inventory.ok) throw new Error("Invalid synthetic workbook")

  // When
  const result = matchLabelsToInventory([label], inventory.rows)

  // Then
  expect(labelSpecies(label)).toBe("pork")
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  expect(result.matches).toEqual([])
  expect(result.mappingRequired).toHaveLength(1)
  expect(result.mappingRequired[0]?.reason).toBe("no_exact_match")
  expect(result.fallbackLabels).toEqual([])
})

test("domestic lot species identifies an otherwise unmarked label", async () => {
  // Given
  const label = await scannedLabel("등심500g.lafx", "제품명:등심", "L01234567890123")

  // When / Then
  expect(labelSpecies(label)).toBe("beef")
})

test("contradictory printed species and domestic history cannot fall back to a match", async () => {
  // Given
  const label = await scannedLabel(
    "돼지고기/목살500g.lafx",
    "제품명:돼지 목살\r\n식육의종류및함량:돼지고기100%",
    "002123456789",
  )

  // When
  const result = matchLabelsToInventory([label], [])

  // Then
  expect(labelSpecies(label)).toBe("conflict")
  expect(result).toMatchObject({
    ok: false,
    error: { kind: "label_species_conflict", relativePath: label.relativePath },
  })
})

test("both species in the product declaration are a conflict", async () => {
  const label = await scannedLabel(
    "혼합육500g.lafx",
    "식육의종류및함량:소고기50%/돼지고기50%",
    "951089200145",
  )
  expect(labelSpecies(label)).toBe("conflict")
})

test("origin and seller names do not count as product species declarations", async () => {
  const label = await scannedLabel(
    "돼지고기/목살500g.lafx",
    "원산지:호주산\r\n제조및판매원:한우마을",
    "951089200145",
  )
  expect(labelSpecies(label)).toBe("pork")
})
