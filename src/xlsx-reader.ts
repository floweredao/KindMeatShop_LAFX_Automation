import { createHash } from "node:crypto"
import { stat } from "node:fs/promises"
import { Readable } from "node:stream"
import ExcelJS from "exceljs"
import JSZip from "jszip"
import { z } from "zod"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import type { InventoryRow, InventoryTableError } from "./inventory-table.ts"
import { parseInventoryTable } from "./inventory-table.ts"
import {
  archiveFitsDeclaredLimits,
  archiveStreamsFitLimits,
  MAX_ARCHIVE_ENTRY_BYTES,
  MAX_ARCHIVE_TOTAL_BYTES,
  readArchiveEntryWithinLimit,
} from "./xlsx-archive-budget.ts"
import { workbookWorksheetsFitCellBudget } from "./xlsx-worksheet-budget.ts"

const WorkbookPathSchema = z.string().trim().min(1).brand("WorkbookPath")
export const maximumWorkbookBytes = 20 * 1024 * 1024
const MAX_WORKSHEET_CELLS = 100_000

type SheetEvaluation =
  | { readonly kind: "invalid"; readonly error: InventoryTableError; readonly sheetName: string }
  | { readonly kind: "match"; readonly rows: readonly InventoryRow[]; readonly sheetName: string }
  | { readonly kind: "no_match" }

export type InventoryWorkbookError =
  | { readonly kind: "invalid_path" }
  | {
      readonly error: InventoryTableError
      readonly kind: "invalid_inventory_sheet"
      readonly sheetName: string
    }
  | { readonly kind: "multiple_matching_sheets"; readonly sheetNames: readonly string[] }
  | { readonly kind: "no_matching_sheet" }
  | { readonly kind: "unreadable_workbook" }

export type InventoryWorkbookResult =
  | {
      readonly ok: true
      readonly rows: readonly InventoryRow[]
      readonly sha256: string
      readonly sheetName: string
    }
  | { readonly ok: false; readonly error: InventoryWorkbookError }

function assertNever(value: never): never {
  throw new TypeError(`Unexpected inventory table error: ${JSON.stringify(value)}`)
}

export async function readInventoryWorkbook(input: unknown): Promise<InventoryWorkbookResult> {
  const workbookPath = WorkbookPathSchema.safeParse(input)
  if (!workbookPath.success) {
    return { ok: false, error: { kind: "invalid_path" } }
  }

  let boundedArchive: JSZip | null = null
  let workbookBytes: Uint8Array
  try {
    if ((await stat(workbookPath.data)).size > maximumWorkbookBytes) {
      return { ok: false, error: { kind: "unreadable_workbook" } }
    }
    const boundedWorkbook = await readRegularFileWithinLimit(
      workbookPath.data,
      maximumWorkbookBytes,
    )
    if (!boundedWorkbook.ok) {
      return { ok: false, error: { kind: "unreadable_workbook" } }
    }
    workbookBytes = boundedWorkbook.bytes
    if (workbookBytes[0] === 0x50 && workbookBytes[1] === 0x4b) {
      if (!archiveFitsDeclaredLimits(workbookBytes)) {
        return { ok: false, error: { kind: "unreadable_workbook" } }
      }
      boundedArchive = await JSZip.loadAsync(workbookBytes)
      if (!(await archiveStreamsFitLimits(boundedArchive))) {
        return { ok: false, error: { kind: "unreadable_workbook" } }
      }
      if (!(await workbookWorksheetsFitCellBudget(boundedArchive, MAX_WORKSHEET_CELLS))) {
        return { ok: false, error: { kind: "unreadable_workbook" } }
      }
    }
  } catch (error) {
    if (error instanceof Error) {
      return { ok: false, error: { kind: "unreadable_workbook" } }
    }
    throw error
  }

  let workbook = new ExcelJS.Workbook()
  try {
    await workbook.xlsx.read(Readable.from([workbookBytes]))
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error
    }

    try {
      const namespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
      if (boundedArchive === null) {
        return { ok: false, error: { kind: "unreadable_workbook" } }
      }
      const archive = boundedArchive
      let normalizedEntryCount = 0
      let inspectedXmlBytes = 0
      for (const entry of Object.values(archive.files)) {
        if (entry.dir || !entry.name.startsWith("xl/") || !entry.name.endsWith(".xml")) {
          continue
        }
        const remainingBudget = MAX_ARCHIVE_TOTAL_BYTES - inspectedXmlBytes
        const inspected = await readArchiveEntryWithinLimit(
          entry,
          Math.min(MAX_ARCHIVE_ENTRY_BYTES, remainingBudget),
          true,
        )
        if (inspected === null || inspected.bytes === null) {
          return { ok: false, error: { kind: "unreadable_workbook" } }
        }
        inspectedXmlBytes += inspected.byteLength
        const xml = inspected.bytes.toString("utf8")
        if (!xml.includes(`xmlns:x="${namespace}"`)) {
          continue
        }
        archive.file(
          entry.name,
          xml
            .replace(`xmlns:x="${namespace}"`, `xmlns="${namespace}"`)
            .replace(/<(\/?)x:/gu, "<$1"),
        )
        normalizedEntryCount += 1
      }
      if (normalizedEntryCount === 0) {
        return { ok: false, error: { kind: "unreadable_workbook" } }
      }
      workbook = new ExcelJS.Workbook()
      const normalizedBytes = await archive.generateAsync({ type: "uint8array" })
      await workbook.xlsx.read(Readable.from([normalizedBytes]))
    } catch (fallbackError) {
      if (fallbackError instanceof Error) {
        return { ok: false, error: { kind: "unreadable_workbook" } }
      }
      throw fallbackError
    }
  }

  if (
    workbook.worksheets.some((sheet) => sheet.rowCount * sheet.columnCount > MAX_WORKSHEET_CELLS)
  ) {
    return { ok: false, error: { kind: "unreadable_workbook" } }
  }

  const evaluations = workbook.worksheets.map((sheet): SheetEvaluation => {
    const table: (string | null)[][] = []
    sheet.eachRow({ includeEmpty: false }, (row) => {
      while (table.length < row.number - 1) {
        table.push([])
      }
      const values: (string | null)[] = []
      row.eachCell({ includeEmpty: false }, (cell) => {
        while (values.length < Number(cell.col) - 1) {
          values.push(null)
        }
        // A merged range whose master cell is empty has no text; ExcelJS throws on `.text`.
        values.push(cell.value === null || cell.value === undefined ? null : cell.text)
      })
      table.push(values)
    })
    const result = parseInventoryTable(table)
    if (result.ok) {
      return { kind: "match", rows: result.rows, sheetName: sheet.name }
    }

    switch (result.error.kind) {
      case "ambiguous_header":
      case "duplicate_header":
      case "invalid_row":
        return { kind: "invalid", error: result.error, sheetName: sheet.name }
      case "header_not_found":
        return result.error.missingHeaders.length <= 2
          ? { kind: "invalid", error: result.error, sheetName: sheet.name }
          : { kind: "no_match" }
      case "invalid_table":
        return { kind: "no_match" }
      default:
        return assertNever(result.error)
    }
  })
  const invalidSheet = evaluations.find(
    (evaluation): evaluation is Extract<SheetEvaluation, { readonly kind: "invalid" }> =>
      evaluation.kind === "invalid",
  )
  if (invalidSheet !== undefined) {
    return {
      ok: false,
      error: {
        error: invalidSheet.error,
        kind: "invalid_inventory_sheet",
        sheetName: invalidSheet.sheetName,
      },
    }
  }

  const matches = evaluations.filter(
    (evaluation): evaluation is Extract<SheetEvaluation, { readonly kind: "match" }> =>
      evaluation.kind === "match",
  )
  if (matches.length > 1) {
    return {
      ok: false,
      error: {
        kind: "multiple_matching_sheets",
        sheetNames: matches.map((match) => match.sheetName),
      },
    }
  }

  const match = matches[0]
  if (match === undefined) {
    return { ok: false, error: { kind: "no_matching_sheet" } }
  }

  return {
    ok: true,
    rows: match.rows,
    sha256: createHash("sha256").update(workbookBytes).digest("hex"),
    sheetName: match.sheetName,
  }
}
