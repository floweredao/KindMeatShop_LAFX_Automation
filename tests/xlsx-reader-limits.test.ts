import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import ExcelJS from "exceljs"
import JSZip from "jszip"
import { readInventoryWorkbook } from "../src/xlsx-reader.ts"

async function withWorkbook(
  bytes: Uint8Array,
  assertion: (path: string) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "kindmeat-xlsx-limit-"))
  const path = join(directory, "fixture.xlsx")
  try {
    await writeFile(path, bytes)
    await assertion(path)
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
}

function forgeUncompressedSize(bytes: Uint8Array, entryName: string, value: number): Uint8Array {
  const forged = bytes.slice()
  const view = new DataView(forged.buffer, forged.byteOffset, forged.byteLength)
  const decoder = new TextDecoder()
  for (let offset = 0; offset <= forged.byteLength - 4; offset += 1) {
    const signature = view.getUint32(offset, true)
    if (signature === 0x04034b50) {
      const nameLength = view.getUint16(offset + 26, true)
      const name = decoder.decode(forged.subarray(offset + 30, offset + 30 + nameLength))
      if (name === entryName) {
        view.setUint32(offset + 22, value, true)
      }
    } else if (signature === 0x02014b50) {
      const nameLength = view.getUint16(offset + 28, true)
      const name = decoder.decode(forged.subarray(offset + 46, offset + 46 + nameLength))
      if (name === entryName) {
        view.setUint32(offset + 24, value, true)
      }
    }
  }
  return forged
}

async function forgeWorksheetDimension(
  bytes: Uint8Array,
  dimension: string,
  terminalCell: { readonly column: string; readonly row: number },
): Promise<Uint8Array> {
  const archive = await JSZip.loadAsync(bytes)
  const worksheet = archive.file("xl/worksheets/sheet1.xml")
  if (worksheet === null) {
    throw new Error("Expected worksheet XML")
  }
  const xml = await worksheet.async("string")
  archive.file(
    "xl/worksheets/sheet1.xml",
    xml
      .replace(/<dimension ref="[^"]+"\/>/u, `<dimension ref="${dimension}"/>`)
      .replace(
        "</sheetData>",
        `<row r="${terminalCell.row}"><c r="${terminalCell.column}${terminalCell.row}" t="inlineStr"><is><t>x</t></is></c></row></sheetData>`,
      ),
  )
  return archive.generateAsync({ type: "uint8array" })
}

test("xlsx_reader_rejects_input_larger_than_the_workbook_budget", async () => {
  await withWorkbook(new Uint8Array(20 * 1024 * 1024 + 1), async (path) => {
    expect(await readInventoryWorkbook(path)).toEqual({
      ok: false,
      error: { kind: "unreadable_workbook" },
    })
  })
})

test("xlsx_reader_rejects_archives_with_too_many_entries", async () => {
  const archive = new JSZip()
  for (let index = 0; index < 513; index += 1) {
    archive.file(`xl/worksheets/sheet-${index}.xml`, "")
  }
  await withWorkbook(await archive.generateAsync({ type: "uint8array" }), async (path) => {
    expect(await readInventoryWorkbook(path)).toEqual({
      ok: false,
      error: { kind: "unreadable_workbook" },
    })
  })
})

test("xlsx_reader_rejects_a_highly_compressed_oversized_entry", async () => {
  const archive = new JSZip()
  archive.file("xl/workbook.xml", "x".repeat(16 * 1024 * 1024 + 1))
  await withWorkbook(
    await archive.generateAsync({ compression: "DEFLATE", type: "uint8array" }),
    async (path) => {
      expect(await readInventoryWorkbook(path)).toEqual({
        ok: false,
        error: { kind: "unreadable_workbook" },
      })
    },
  )
})

test("xlsx_reader_enforces_the_limit_while_inflating_forged_metadata", async () => {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("이력번호")
  sheet.addRow(["품목", "상품명", "원산지", "이력번호"])
  sheet.addRow(["수입 돼지고기", "항정살", "칠레산", 915047900063])
  const archive = await JSZip.loadAsync(await workbook.xlsx.writeBuffer())
  const oversizedEntry = "xl/oversized.xml"
  archive.file(oversizedEntry, "x".repeat(16 * 1024 * 1024 + 1))
  const bytes = await archive.generateAsync({ compression: "DEFLATE", type: "uint8array" })
  await withWorkbook(forgeUncompressedSize(bytes, oversizedEntry, 1), async (path) => {
    expect(await readInventoryWorkbook(path)).toEqual({
      ok: false,
      error: { kind: "unreadable_workbook" },
    })
  })
})

test("xlsx_reader_rejects_a_sparse_sheet_whose_declared_cell_range_exceeds_the_budget", async () => {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("이력번호")
  sheet.addRow(["품목", "상품명", "원산지", "이력번호"])
  sheet.addRow(["수입 돼지고기", "항정살", "칠레산", 915047900063])
  const bytes = await forgeWorksheetDimension(
    new Uint8Array(await workbook.xlsx.writeBuffer()),
    "A1:CW1001",
    { column: "CW", row: 1001 },
  )

  await withWorkbook(bytes, async (path) => {
    expect(await readInventoryWorkbook(path)).toEqual({
      ok: false,
      error: { kind: "unreadable_workbook" },
    })
  })
})
