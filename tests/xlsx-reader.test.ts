import { describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import ExcelJS from "exceljs"
import JSZip from "jszip"
import { readInventoryWorkbook } from "../src/xlsx-reader.ts"

type SheetFixture = {
  readonly name: string
  readonly rows: readonly (readonly (number | string | null)[])[]
}

async function createWorkbookFile(sheets: readonly SheetFixture[]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "kindmeat-xlsx-"))
  const path = join(directory, "fixture.xlsx")
  const workbook = new ExcelJS.Workbook()

  for (const fixture of sheets) {
    const sheet = workbook.addWorksheet(fixture.name)
    for (const row of fixture.rows) {
      sheet.addRow([...row])
    }
  }

  await workbook.xlsx.writeFile(path)
  return path
}

async function removeWorkbook(path: string): Promise<void> {
  await rm(dirname(path), { force: true, recursive: true })
}

async function prefixSpreadsheetNamespace(path: string): Promise<void> {
  const namespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
  const archive = await JSZip.loadAsync(await readFile(path))
  for (const entry of Object.values(archive.files)) {
    if (entry.dir || !entry.name.startsWith("xl/") || !entry.name.endsWith(".xml")) {
      continue
    }
    const xml = await entry.async("string")
    if (!xml.includes(`xmlns="${namespace}"`)) {
      continue
    }
    archive.file(
      entry.name,
      xml
        .replace(`xmlns="${namespace}"`, `xmlns:x="${namespace}"`)
        .replace(/<(\/?)([A-Za-z][\w-]*)(?=[\s/>])/gu, "<$1x:$2"),
    )
  }
  await writeFile(path, await archive.generateAsync({ type: "uint8array" }))
}

describe("readInventoryWorkbook", () => {
  test("xlsx_reader_selects_the_only_semantic_inventory_sheet", async () => {
    // Given
    const path = await createWorkbookFile([
      { name: "안내", rows: [["이 파일은 테스트용입니다"]] },
      {
        name: "이력번호",
        rows: [
          ["원산지", "이력번호", "품목", "상품명"],
          ["독일", 915047900063, "수입 돼지고기", "수입 삼겹살"],
        ],
      },
    ])

    try {
      // When
      const result = await readInventoryWorkbook(path)

      // Then
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.sheetName).toBe("이력번호")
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
            sourceRow: 2,
          })
        }
      }
    } finally {
      await removeWorkbook(path)
    }
  })

  test("xlsx_reader_accepts_prefixed_spreadsheet_namespace_with_shifted_headers", async () => {
    // Given
    const path = await createWorkbookFile([
      {
        name: "이력번호 관리대장",
        rows: [
          ["이력번호 관리대장"],
          [null, null, null, null, "작성일: 2026-07-18"],
          [null, null, null, null, null, "담당자:"],
          ["품목", "상품명", "원산지", "이력번호", "수출국 도축일자", "소비기한"],
          ["수입 돼지고기", "수입 삼겹살", "네덜란드", 935002402586, null, null],
        ],
      },
    ])
    await prefixSpreadsheetNamespace(path)

    try {
      // When
      const result = await readInventoryWorkbook(path)

      // Then
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.sheetName).toBe("이력번호 관리대장")
        expect(result.rows).toHaveLength(1)
        expect(result.rows[0]?.sourceRow).toBe(5)
        expect(String(result.rows[0]?.historyNumber)).toBe("935002402586")
      }
    } finally {
      await removeWorkbook(path)
    }
  })

  test("xlsx_reader_rejects_workbook_without_semantic_inventory_sheet", async () => {
    // Given
    const path = await createWorkbookFile([{ name: "안내", rows: [["메모", "값"]] }])

    try {
      // When
      const result = await readInventoryWorkbook(path)

      // Then
      expect(result).toEqual({ ok: false, error: { kind: "no_matching_sheet" } })
    } finally {
      await removeWorkbook(path)
    }
  })

  test("xlsx_reader_rejects_multiple_semantic_inventory_sheets", async () => {
    // Given
    const rows = [
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "항정살", "칠레산", null],
    ]
    const path = await createWorkbookFile([
      { name: "현재", rows },
      { name: "과거", rows },
    ])

    try {
      // When
      const result = await readInventoryWorkbook(path)

      // Then
      expect(result).toEqual({
        ok: false,
        error: { kind: "multiple_matching_sheets", sheetNames: ["현재", "과거"] },
      })
    } finally {
      await removeWorkbook(path)
    }
  })

  test("xlsx_reader_rejects_semantic_sheet_with_missing_required_header", async () => {
    // Given
    const path = await createWorkbookFile([
      {
        name: "불완전",
        rows: [
          ["품목", "상품명", "원산지"],
          ["수입 돼지고기", "항정살", "칠레산"],
        ],
      },
    ])

    try {
      // When
      const result = await readInventoryWorkbook(path)

      // Then
      expect(result).toEqual({
        ok: false,
        error: {
          error: { kind: "header_not_found", missingHeaders: ["이력번호"] },
          kind: "invalid_inventory_sheet",
          sheetName: "불완전",
        },
      })
    } finally {
      await removeWorkbook(path)
    }
  })

  test("xlsx_reader_ignores_an_emptied_merged_title_cell", async () => {
    // Given: the store cleared the merged title above the header row.
    const directory = await mkdtemp(join(tmpdir(), "kindmeat-merged-xlsx-"))
    const path = join(directory, "merged.xlsx")
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet("이력번호")
    sheet.addRow([null, null, null, null])
    sheet.mergeCells("A1:D1")
    sheet.addRow(["품목", "상품명", "원산지", "이력번호"])
    sheet.addRow(["수입 돼지고기", "수입 삼겹살", "독일", "915047900063"])
    await workbook.xlsx.writeFile(path)

    try {
      // When
      const result = await readInventoryWorkbook(path)

      // Then
      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error(JSON.stringify(result))
      expect(result.rows.map((row) => String(row.historyNumber))).toEqual(["915047900063"])
    } finally {
      await removeWorkbook(path)
    }
  })

  test("xlsx_reader_rejects_corrupt_xlsx", async () => {
    // Given
    const directory = await mkdtemp(join(tmpdir(), "kindmeat-corrupt-xlsx-"))
    const path = join(directory, "corrupt.xlsx")
    await writeFile(path, "not an xlsx", "utf8")

    try {
      // When
      const result = await readInventoryWorkbook(path)

      // Then
      expect(result).toEqual({ ok: false, error: { kind: "unreadable_workbook" } })
    } finally {
      await removeWorkbook(path)
    }
  })

  test("xlsx_reader_rejects_empty_path", async () => {
    // Given
    const path = " "

    // When
    const result = await readInventoryWorkbook(path)

    // Then
    expect(result).toEqual({ ok: false, error: { kind: "invalid_path" } })
  })
})
