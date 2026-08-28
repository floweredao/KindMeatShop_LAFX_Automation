import { describe, expect, test } from "bun:test"
import { parseInventoryTable } from "../src/inventory-table.ts"

describe("parseInventoryTable", () => {
  test("xlsx_import_discovers_semantic_columns_when_reordered", () => {
    // Given
    const table = [
      ["2026년 이력번호 관리표"],
      ["원산지", "이력번호", "품목", "상품명"],
      ["독일", 915047900063, "수입 돼지고기", "수입 삼겹살"],
    ]

    // When
    const result = parseInventoryTable(table)

    // Then
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.rows).toHaveLength(1)
      const row = result.rows[0]
      expect(row).toBeDefined()
      if (row !== undefined) {
        expect({
          category: String(row.category),
          historyNumber: row.historyNumber === null ? null : String(row.historyNumber),
          origin: String(row.origin),
          productName: String(row.productName),
          sourceRow: row.sourceRow,
        }).toEqual({
          category: "수입 돼지고기",
          historyNumber: "915047900063",
          origin: "독일",
          productName: "수입 삼겹살",
          sourceRow: 3,
        })
      }
    }
  })

  test("xlsx_import_normalizes_unicode_and_whitespace", () => {
    // Given
    const table = [
      [" 품목 ", "상품명", "원산지", "이력번호"],
      ["수입   돼지고기", "  수입　목살  ", " 칠레산 ", " 912009700435 "],
    ]

    // When
    const result = parseInventoryTable(table)

    // Then
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.rows).toHaveLength(1)
      const row = result.rows[0]
      expect(row).toBeDefined()
      if (row !== undefined) {
        expect({
          category: String(row.category),
          historyNumber: row.historyNumber === null ? null : String(row.historyNumber),
          origin: String(row.origin),
          productName: String(row.productName),
          sourceRow: row.sourceRow,
        }).toEqual({
          category: "수입 돼지고기",
          historyNumber: "912009700435",
          origin: "칠레산",
          productName: "수입 목살",
          sourceRow: 2,
        })
      }
    }
  })

  test("xlsx_import_preserves_blank_history_number_as_null", () => {
    // Given
    const table = [
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "항정살", "칠레산", null],
    ]

    // When
    const result = parseInventoryTable(table)

    // Then
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.rows).toHaveLength(1)
      const row = result.rows[0]
      expect(row).toBeDefined()
      if (row !== undefined) {
        expect({
          category: String(row.category),
          historyNumber: row.historyNumber === null ? null : String(row.historyNumber),
          origin: String(row.origin),
          productName: String(row.productName),
          sourceRow: row.sourceRow,
        }).toEqual({
          category: "수입 돼지고기",
          historyNumber: null,
          origin: "칠레산",
          productName: "항정살",
          sourceRow: 2,
        })
      }
    }
  })

  test("xlsx_import_preserves_intentional_duplicate_history_numbers", () => {
    // Given
    const table = [
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "수입 삼겹살", "독일", "915047900063"],
      ["수입 돼지고기", "벌집 삼겹살", "독일", "915047900063"],
    ]

    // When
    const result = parseInventoryTable(table)

    // Then
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(
        result.rows.map((row) => (row.historyNumber === null ? null : String(row.historyNumber))),
      ).toEqual(["915047900063", "915047900063"])
    }
  })

  test("session_aborts_when_headers_missing", () => {
    // Given
    const table = [
      ["품목", "상품명", "원산지"],
      ["수입 돼지고기", "항정살", "칠레산"],
    ]

    // When
    const result = parseInventoryTable(table)

    // Then
    expect(result).toEqual({
      ok: false,
      error: { kind: "header_not_found", missingHeaders: ["이력번호"] },
    })
  })

  test("session_aborts_when_required_header_is_duplicated", () => {
    // Given
    const table = [
      ["품목", "상품명", "원산지", "이력번호", "이력번호"],
      ["수입 돼지고기", "항정살", "칠레산", "900000000001", "900000000002"],
    ]

    // When
    const result = parseInventoryTable(table)

    // Then
    expect(result).toEqual({
      ok: false,
      error: { kind: "duplicate_header", header: "이력번호" },
    })
  })

  test("header_tie_rejects_multiple_equally_strong_header_rows", () => {
    // Given
    const table = [
      ["품목", "상품명", "원산지", "이력번호"],
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 소고기", "스지", "미국산", "803003009023"],
    ]

    // When
    const result = parseInventoryTable(table)

    // Then
    expect(result).toEqual({
      error: { kind: "ambiguous_header", sourceRows: [1, 2] },
      ok: false,
    })
  })

  test("xlsx_import_does_not_mutate_source_rows", () => {
    // Given
    const table = Object.freeze([
      Object.freeze(["품목", "상품명", "원산지", "이력번호"]),
      Object.freeze(["수입 소고기", "소목등심", "미국산", "803010000313"]),
    ])

    // When
    const result = parseInventoryTable(table)

    // Then
    expect(result.ok).toBe(true)
    expect(table).toEqual([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 소고기", "소목등심", "미국산", "803010000313"],
    ])
  })

  test("session_aborts_when_table_shape_is_invalid", () => {
    // Given
    const table = { rows: "not an array" }

    // When
    const result = parseInventoryTable(table)

    // Then
    expect(result).toEqual({ ok: false, error: { kind: "invalid_table" } })
  })

  test("session_aborts_when_required_product_cell_is_blank", () => {
    // Given
    const table = [
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", " ", "칠레산", "912009700435"],
    ]

    // When
    const result = parseInventoryTable(table)

    // Then
    expect(result).toEqual({
      ok: false,
      error: { field: "상품명", kind: "invalid_row", sourceRow: 2 },
    })
  })

  test("xlsx_import_skips_fully_blank_trailing_rows", () => {
    // Given
    const table = [
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "항정살", "칠레산", null],
      [null, null, null, null],
    ]

    // When
    const result = parseInventoryTable(table)

    // Then
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.rows).toHaveLength(1)
    }
  })
})
