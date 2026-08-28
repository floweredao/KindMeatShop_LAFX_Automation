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

  test("imported_prefix_in_workbook_matches_the_unqualified_shop_filename", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "꽃삼겹살500g.lafx"), makeLafxTestFixture("label"))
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
        expect(result.unmatchedLabels).toEqual([])
        expect(result.matches).toHaveLength(1)
        expect(result.matches[0]?.inventory.sourceRow).toBe(2)
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("imported_prefix_alias_requires_imported_pork_category_and_exact_suffix", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "꽃삼겹살500g.lafx"), makeLafxTestFixture("label"))

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) {
        throw new Error(JSON.stringify(labels.error))
      }
      const unrelatedRows = [
        ["돼지고기", "수입 꽃삼겹살 500g", "국내산", "917090000815"],
        ["수입 소고기", "수입 꽃삼겹살 500g", "스페인", "803003009023"],
        ["수입 돼지고기", "수입 통꽃삼겹살 500g", "스페인", "917090000815"],
      ] as const

      for (const row of unrelatedRows) {
        // When
        const result = matchLabelsToInventory(
          labels.labels,
          inventoryRows([["품목", "상품명", "원산지", "이력번호"], row]),
        )

        // Then
        expect(result.ok).toBe(true)
        if (result.ok) {
          expect(result.matches).toEqual([])
          expect(result.unmatchedLabels).toHaveLength(1)
        }
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("beef_rib_alias_matches_the_actual_shop_filename_to_the_inventory_name", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "미국산소갈비살(미국산)500g.lafx"), makeLafxTestFixture("label"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 소고기", "미국산 갈비살", "미국산", "803003009023"],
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
        expect(result.unmatchedLabels).toEqual([])
        expect(result.matches).toHaveLength(1)
        expect(String(result.matches[0]?.inventory.historyNumber)).toBe("803003009023")
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("requested_shop_aliases_match_exact_inventory_names_without_cross_origin", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    const expectedHistoryByFile = new Map([
      ["알꼬리500g.lafx", "801085300204"],
      ["선물세트 LA갈비(구이용)500g.lafx", "803003009025"],
      ["선물세트 LA갈비(찜용)500g.lafx", "803003009025"],
      ["선물세트 소찜갈비500g.lafx", "803003009026"],
      ["수입 스지500g.lafx", "801085300203"],
      ["호주갈비살500g.lafx", "801085300201"],
    ])
    for (const fileName of expectedHistoryByFile.keys()) {
      await writeFile(join(root, fileName), makeLafxTestFixture(fileName))
    }
    await writeFile(join(root, "호주 앞다리살500g.lafx"), makeLafxTestFixture("refrigerated pork"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 소고기", "호주산 소갈비살", "호주산", "801085300201"],
      ["수입 소고기", "미국산 갈비살", "미국산", "803003009023"],
      ["수입 소고기", "소앞다리살", "호주산", "801085300202"],
      ["수입 소고기", "스지", "호주산", "801085300203"],
      ["수입 소고기", "소알꼬리", "호주산", "801085300204"],
      ["수입 소고기", "LA갈비", "미국산", "803003009025"],
      ["수입 소고기", "소찜갈비", "미국산", "803003009026"],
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
        expect(result.unmatchedLabels.map((label) => label.fileName)).toEqual([
          "호주 앞다리살500g.lafx",
        ])
        expect(
          new Map(
            result.matches.map((match) => [
              match.label.fileName,
              String(match.inventory.historyNumber),
            ]),
          ),
        ).toEqual(expectedHistoryByFile)
        expect(
          result.matches.some(
            (match) =>
              match.label.fileName === "호주갈비살500g.lafx" &&
              match.inventory.productName === "미국산 갈비살",
          ),
        ).toBe(false)
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("gift_set_beef_aliases_reject_pork_inventory_categories", async () => {
    const root = await createTemporaryLabelFolder()
    await writeFile(
      join(root, "선물세트 LA갈비(구이용)500g.lafx"),
      makeLafxTestFixture("beef gift"),
    )
    await writeFile(join(root, "선물세트 소찜갈비500g.lafx"), makeLafxTestFixture("beef gift"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "LA갈비", "미국산", "903003009025"],
      ["수입 돼지고기", "소찜갈비", "미국산", "903003009026"],
    ])

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) {
        throw new Error(JSON.stringify(labels.error))
      }

      const result = matchLabelsToInventory(labels.labels, inventory)

      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.matches).toEqual([])
        expect(result.unmatchedLabels.map((label) => label.fileName).toSorted()).toEqual(
          ["선물세트 LA갈비(구이용)500g.lafx", "선물세트 소찜갈비500g.lafx"].toSorted(),
        )
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("imported_beef_alias_requires_the_category_origin_and_exact_cut_suffix", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "미국산소갈비살(미국산)500g.lafx"), makeLafxTestFixture("label"))

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) {
        throw new Error(JSON.stringify(labels.error))
      }
      const unrelatedRows = [
        ["수입 돼지고기", "미국산 갈비살", "미국산", "903090003031"],
        ["수입 소고기", "호주산 갈비살", "호주산", "801085300201"],
        ["수입 소고기", "미국산 꽃갈비살", "미국산", "803003009023"],
      ] as const

      for (const row of unrelatedRows) {
        // When
        const result = matchLabelsToInventory(
          labels.labels,
          inventoryRows([["품목", "상품명", "원산지", "이력번호"], row]),
        )

        // Then
        expect(result.ok).toBe(true)
        if (result.ok) {
          expect(result.matches).toEqual([])
          expect(result.unmatchedLabels).toHaveLength(1)
        }
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("qualified_beef_alias_with_blank_history_is_reported_as_missing_history", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "미국산소갈비살(미국산)500g.lafx"), makeLafxTestFixture("label"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 소고기", "미국산 갈비살", "미국산", null],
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
        expect(result.unmatchedLabels).toEqual([])
        expect(result.skippedLabels).toEqual([
          {
            kind: "missing_history_number",
            partName: "미국산소갈비살",
            relativePath: "미국산소갈비살(미국산)500g.lafx",
            sourceRow: 2,
          },
        ])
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

  test("beef_rib_alias_still_blocks_multiple_inventory_candidates", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "미국산소갈비살(미국산)500g.lafx"), makeLafxTestFixture("label"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 소고기", "미국산 갈비살", "미국산", "803003009023"],
      ["수입 소고기", "미국산 소갈비살", "미국산", "803090008305"],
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
          partName: "미국산소갈비살",
          relativePath: "미국산소갈비살(미국산)500g.lafx",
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
