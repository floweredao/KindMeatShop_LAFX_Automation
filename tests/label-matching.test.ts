import { describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { InventoryRow } from "../src/inventory-table.ts"
import { parseInventoryTable } from "../src/inventory-table.ts"
import { scanLabelFolder } from "../src/label-inventory.ts"
import { matchLabelsToInventory } from "../src/label-matching.ts"
import { makeLafxTestFixture } from "./lafx-test-fixture.ts"

function inventoryRows(
  table: readonly (readonly (number | string | null)[])[],
): readonly InventoryRow[] {
  const result = parseInventoryTable(table)
  if (!result.ok) {
    throw new Error(JSON.stringify(result.error))
  }
  return result.rows
}

async function createTemporaryLabelFolder(): Promise<string> {
  return mkdtemp(join(tmpdir(), "kindmeat-labels-"))
}

describe("matchLabelsToInventory", () => {
  test("same_part_distinct_processing_templates_are_preserved", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "수입삼겹살(구이용)500g.lafx"), makeLafxTestFixture("grill"))
    await writeFile(join(root, "수입삼겹살(대패용)500g.lafx"), makeLafxTestFixture("thin"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "수입 삼겹살", "독일", "915047900063"],
    ])

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) {
        throw new Error(JSON.stringify(labels.error))
      }

      // When
      const result = matchLabelsToInventory(labels.labels, inventory)

      // Then
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.matches.map((match) => match.label.fileName)).toEqual([
          "수입삼겹살(구이용)500g.lafx",
          "수입삼겹살(대패용)500g.lafx",
        ])
        expect(result.matches.map((match) => String(match.inventory.historyNumber))).toEqual([
          "915047900063",
          "915047900063",
        ])
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("xlsx_product_weight_suffix_does_not_hide_the_part_match", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "수입 꽃삼겹살500g(구이용).lafx"), makeLafxTestFixture("label"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "수입 꽃삼겹살 500g", "스페인", "917090000815"],
    ])

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) {
        throw new Error(JSON.stringify(labels.error))
      }

      // When
      const result = matchLabelsToInventory(labels.labels, inventory)

      // Then
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.matches).toHaveLength(1)
        expect(result.matches[0]?.inventory.sourceRow).toBe(2)
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("label_matching_keeps_unmapped_labels_as_untouched_copies", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "갈매기살500g.lafx"), makeLafxTestFixture("label"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "항정살", "칠레산", "912009700435"],
    ])

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) {
        throw new Error(JSON.stringify(labels.error))
      }

      // When
      const result = matchLabelsToInventory(labels.labels, inventory)

      // Then
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.matches).toEqual([])
        expect(result.unmatchedLabels.map((label) => label.relativePath)).toEqual([
          "갈매기살500g.lafx",
        ])
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("label_matching_blocks_ambiguous_product_rows", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "항정살500g.lafx"), makeLafxTestFixture("label"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "항정살", "칠레산", "912009700435"],
      ["수입 돼지고기", "항정살", "멕시코산", "915047900063"],
    ])

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) {
        throw new Error(JSON.stringify(labels.error))
      }

      // When
      const result = matchLabelsToInventory(labels.labels, inventory)

      // Then
      expect(result).toEqual({
        ok: false,
        error: {
          kind: "ambiguous_product_mapping",
          partName: "항정살",
          relativePath: "항정살500g.lafx",
          sourceRows: [2, 3],
        },
      })
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("label_matching_skips_only_the_label_with_blank_history_number", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "항정살500g.lafx"), makeLafxTestFixture("label"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "항정살", "칠레산", null],
    ])

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) {
        throw new Error(JSON.stringify(labels.error))
      }

      // When
      const result = matchLabelsToInventory(labels.labels, inventory)

      // Then
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.matches).toEqual([])
        expect(result.skippedLabels).toEqual([
          {
            kind: "missing_history_number",
            partName: "항정살",
            relativePath: "항정살500g.lafx",
            sourceRow: 2,
          },
        ])
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })
})
