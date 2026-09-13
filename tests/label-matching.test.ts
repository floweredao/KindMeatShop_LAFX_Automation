import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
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

  test("imported_prefix_in_workbook_requires_an_explicit_link_for_unqualified_filename", async () => {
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
        expect(result.unmatchedLabels).toHaveLength(1)
        expect(result.matches).toEqual([])
        expect(result.mappingRequired[0]?.reason).toBe("no_exact_match")
        expect(result.fallbackLabels).toEqual([])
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

  test("beef_rib_alias_requires_explicit_link_to_a_different_inventory_name", async () => {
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
        expect(result.unmatchedLabels).toHaveLength(1)
        expect(result.matches).toEqual([])
        expect(result.mappingRequired[0]?.reason).toBe("no_exact_match")
        expect(result.fallbackLabels).toEqual([])
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("removed_shop_aliases_stay_unresolved_and_cold_pork_rejects_beef_candidates", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    const expectedHistoryByFile = new Map([
      ["알꼬리500g.lafx", "801085300204"],
      ["선물세트 LA갈비(구이용)500g.lafx", "803003009025"],
      ["선물세트 LA갈비(찜용)500g.lafx", "803003009025"],
      ["선물세트 소찜갈비500g.lafx", "803003009026"],
      ["수입 스지500g.lafx", "801085300203"],
      ["소고기/호주 앞다리살500g.lafx", "801085300202"],
      ["호주갈비살500g.lafx", "801085300201"],
    ])
    for (const fileName of expectedHistoryByFile.keys()) {
      const absolutePath = join(root, ...fileName.split("/"))
      await mkdir(dirname(absolutePath), { recursive: true })
      await writeFile(absolutePath, makeLafxTestFixture(fileName))
    }
    const coldPork = join(root, "돼지고기", "냉장", "앞다리살500g.lafx")
    await mkdir(dirname(coldPork), { recursive: true })
    await writeFile(coldPork, makeLafxTestFixture("refrigerated pork"))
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
        expect(result.unmatchedLabels.map((label) => label.relativePath).sort()).toEqual(
          [...expectedHistoryByFile.keys(), "돼지고기/냉장/앞다리살500g.lafx"].sort(),
        )
        expect(result.matches).toEqual([])
        expect(result.mappingRequired).toHaveLength(8)
        expect(
          result.mappingRequired.find(
            (item) => item.relativePath === "돼지고기/냉장/앞다리살500g.lafx",
          )?.candidates,
        ).toEqual([])
        expect(result.fallbackLabels).toEqual([])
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

  test("contextual_species_requires_mapping_without_embedded_fallback_on_known_species_conflict", async () => {
    const root = await createTemporaryLabelFolder()
    const labelPath = join(root, "돼지고기", "갈비살500g.lafx")
    await mkdir(dirname(labelPath), { recursive: true })
    await writeFile(labelPath, makeLafxTestFixture("known pork"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 소고기", "갈비살", "미국산", "803003009023"],
    ])

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) throw new Error(JSON.stringify(labels.error))

      const result = matchLabelsToInventory(labels.labels, inventory)

      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.matches).toEqual([])
        expect(result.fallbackLabels).toEqual([])
        expect(result.mappingRequired).toMatchObject([
          { reason: "no_exact_match", candidates: [], relativePath: "돼지고기/갈비살500g.lafx" },
        ])
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("australian_forequarter_rejects_exact_unapproved_pork_identity", async () => {
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "호주 앞다리살500g.lafx"), makeLafxTestFixture("australian beef"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "호주 앞다리살", "미국산", "912345678901"],
    ])

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) throw new Error(JSON.stringify(labels.error))

      const result = matchLabelsToInventory(labels.labels, inventory)

      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.matches).toEqual([])
        expect(result.fallbackLabels).toEqual([])
        expect(result.mappingRequired).toMatchObject([
          { reason: "no_exact_match", candidates: [], relativePath: "호주 앞다리살500g.lafx" },
        ])
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("origin_multiple_candidates_require_a_persisted_product_identity", async () => {
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "수입 스지500g.lafx"), makeLafxTestFixture("originless"))
    const inventory = inventoryRows([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 소고기", "스지", "미국산", "803003009023"],
      ["수입 소고기", "스지", "호주산", "801085300203"],
    ])

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) throw new Error(JSON.stringify(labels.error))

      const result = matchLabelsToInventory(labels.labels, inventory)

      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(Reflect.get(result, "mappingRequired")).toMatchObject([
          {
            candidates: [
              { category: "수입 소고기", origin: "미국산", productName: "스지" },
              { category: "수입 소고기", origin: "호주산", productName: "스지" },
            ],
            partName: "수입 스지",
            relativePath: "수입 스지500g.lafx",
            species: "unknown",
          },
        ])
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("mapping_binding_reads_the_latest_history_from_the_current_xlsx_row", async () => {
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "수입 스지500g.lafx"), makeLafxTestFixture("originless"))
    const binding = {
      mode: "explicit_product_link" as const,
      workspaceId: "workspace-a",
      label: {
        partName: "수입 스지",
        relativePath: "수입 스지500g.lafx",
        species: "unknown" as const,
      },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    }

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) throw new Error(JSON.stringify(labels.error))
      const first = matchLabelsToInventory(
        labels.labels,
        inventoryRows([
          ["품목", "상품명", "원산지", "이력번호"],
          ["수입 소고기", "스지", "미국산", "803003009023"],
          ["수입 소고기", "스지", "호주산", "801085300203"],
        ]),
        [binding],
        "workspace-a",
      )
      const refreshed = matchLabelsToInventory(
        labels.labels,
        inventoryRows([
          ["품목", "상품명", "원산지", "이력번호"],
          ["수입 소고기", "스지", "미국산", "803003009999"],
          ["수입 소고기", "스지", "호주산", "801085300203"],
        ]),
        [binding],
        "workspace-a",
      )

      expect(first.ok).toBe(true)
      expect(refreshed.ok).toBe(true)
      if (first.ok && refreshed.ok) {
        expect(String(first.matches[0]?.inventory.historyNumber)).toBe("803003009023")
        expect(String(refreshed.matches[0]?.inventory.historyNumber)).toBe("803003009999")
      }
      expect(JSON.stringify(binding)).not.toContain("historyNumber")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("missing_bound_identity_requires_reselection_even_with_one_candidate", async () => {
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "수입 스지500g.lafx"), makeLafxTestFixture("originless"))
    const binding = {
      mode: "explicit_product_link" as const,
      workspaceId: "workspace-a",
      label: {
        partName: "수입 스지",
        relativePath: "수입 스지500g.lafx",
        species: "unknown" as const,
      },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    }

    try {
      const labels = await scanLabelFolder(root)
      if (!labels.ok) throw new Error(JSON.stringify(labels.error))

      const result = matchLabelsToInventory(
        labels.labels,
        inventoryRows([
          ["품목", "상품명", "원산지", "이력번호"],
          ["수입 소고기", "스지", "호주산", "801085300203"],
        ]),
        [binding],
        "workspace-a",
      )

      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.matches).toEqual([])
        expect(result.mappingRequired).toEqual([
          expect.objectContaining({
            candidates: [{ category: "수입 소고기", origin: "호주산", productName: "스지" }],
          }),
        ])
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

  test("qualified_beef_alias_with_blank_history_still_requires_product_registration", async () => {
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
        expect(result.unmatchedLabels).toHaveLength(1)
        expect(result.skippedLabels).toEqual([])
        expect(result.fallbackLabels).toEqual([])
        expect(result.mappingRequired[0]?.reason).toBe("no_exact_match")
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

  test("label_matching_requires_a_choice_for_multiple_product_identities", async () => {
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
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.mappingRequired).toMatchObject([
          {
            reason: "multiple_products",
            candidates: [
              { category: "수입 돼지고기", origin: "칠레산", productName: "항정살" },
              { category: "수입 돼지고기", origin: "멕시코산", productName: "항정살" },
            ],
            partName: "항정살",
            relativePath: "항정살500g.lafx",
            species: "unknown",
          },
        ])
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("beef_rib_alias_requires_a_choice_for_multiple_product_identities", async () => {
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
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.mappingRequired).toMatchObject([
          {
            reason: "no_exact_match",
            candidates: [
              { category: "수입 소고기", origin: "미국산", productName: "미국산 갈비살" },
              { category: "수입 소고기", origin: "미국산", productName: "미국산 소갈비살" },
            ],
            partName: "미국산소갈비살(미국산)",
            relativePath: "미국산소갈비살(미국산)500g.lafx",
            species: "unknown",
          },
        ])
      }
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
