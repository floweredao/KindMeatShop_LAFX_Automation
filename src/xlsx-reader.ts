import { readFile, stat } from "node:fs/promises"
import { Readable } from "node:stream"
import ExcelJS from "exceljs"
import JSZip from "jszip"
import { z } from "zod"
import type { InventoryRow, InventoryTableError } from "./inventory-table.ts"
import { parseInventoryTable } from "./inventory-table.ts"

const WorkbookPathSchema = z.string().trim().min(1).brand("WorkbookPath")
const MAX_ARCHIVE_ENTRIES = 512
const MAX_ARCHIVE_ENTRY_BYTES = 16 * 1024 * 1024
const MAX_ARCHIVE_TOTAL_BYTES = 64 * 1024 * 1024
const MAX_WORKBOOK_BYTES = 20 * 1024 * 1024
const MAX_WORKSHEET_CELLS = 100_000
const ZIP_CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50
const ZIP_END_SIGNATURE = 0x06054b50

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
  | { readonly ok: true; readonly rows: readonly InventoryRow[]; readonly sheetName: string }
  | { readonly ok: false; readonly error: InventoryWorkbookError }

function assertNever(value: never): never {
  throw new TypeError(`Unexpected inventory table error: ${JSON.stringify(value)}`)
}

function archiveIsWithinLimits(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const minimumEndOffset = Math.max(0, bytes.byteLength - 65_557)
  let endOffset = -1
  for (let offset = bytes.byteLength - 22; offset >= minimumEndOffset; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_END_SIGNATURE) {
      endOffset = offset
      break
    }
  }
  if (endOffset < 0 || endOffset + 22 > bytes.byteLength) {
    return false
  }

  const diskNumber = view.getUint16(endOffset + 4, true)
  const centralDirectoryDisk = view.getUint16(endOffset + 6, true)
  const entriesOnDisk = view.getUint16(endOffset + 8, true)
  const entryCount = view.getUint16(endOffset + 10, true)
  const centralDirectorySize = view.getUint32(endOffset + 12, true)
  const centralDirectoryOffset = view.getUint32(endOffset + 16, true)
  const commentLength = view.getUint16(endOffset + 20, true)
  if (
    diskNumber !== 0 ||
    centralDirectoryDisk !== 0 ||
    entriesOnDisk !== entryCount ||
    entryCount > MAX_ARCHIVE_ENTRIES ||
    endOffset + 22 + commentLength !== bytes.byteLength ||
    centralDirectoryOffset + centralDirectorySize > endOffset
  ) {
    return false
  }

  let cursor = centralDirectoryOffset
  let totalUncompressedBytes = 0
  for (let index = 0; index < entryCount; index += 1) {
    if (
      cursor + 46 > bytes.byteLength ||
      view.getUint32(cursor, true) !== ZIP_CENTRAL_DIRECTORY_SIGNATURE
    ) {
      return false
    }
    const uncompressedBytes = view.getUint32(cursor + 24, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const extraLength = view.getUint16(cursor + 30, true)
    const entryCommentLength = view.getUint16(cursor + 32, true)
    totalUncompressedBytes += uncompressedBytes
    if (
      uncompressedBytes === 0xffffffff ||
      uncompressedBytes > MAX_ARCHIVE_ENTRY_BYTES ||
      totalUncompressedBytes > MAX_ARCHIVE_TOTAL_BYTES
    ) {
      return false
    }
    cursor += 46 + nameLength + extraLength + entryCommentLength
  }
  return cursor === centralDirectoryOffset + centralDirectorySize
}

function readEntryWithinLimit(
  entry: JSZip.JSZipObject,
  maximumBytes: number,
  collectBytes: boolean,
): Promise<{ readonly byteLength: number; readonly bytes: Buffer | null } | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    const stream = entry.nodeStream("nodebuffer")
    let byteLength = 0
    let settled = false
    stream.on("data", (chunk: unknown) => {
      if (settled) {
        return
      }
      if (!ArrayBuffer.isView(chunk)) {
        settled = true
        if (stream instanceof Readable) {
          stream.destroy()
        } else {
          stream.pause()
        }
        reject(new TypeError("Unexpected XLSX archive stream chunk"))
        return
      }
      byteLength += chunk.byteLength
      if (byteLength > maximumBytes) {
        settled = true
        if (stream instanceof Readable) {
          stream.destroy()
        } else {
          stream.pause()
        }
        resolve(null)
        return
      }
      if (collectBytes) {
        chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))
      }
    })
    stream.on("error", (error: unknown) => {
      if (!settled) {
        settled = true
        reject(error)
      }
    })
    stream.on("end", () => {
      if (!settled) {
        settled = true
        resolve({
          byteLength,
          bytes: collectBytes ? Buffer.concat(chunks, byteLength) : null,
        })
      }
    })
  })
}

async function archiveStreamsAreWithinLimits(archive: JSZip): Promise<boolean> {
  let totalUncompressedBytes = 0
  for (const entry of Object.values(archive.files)) {
    if (entry.dir) {
      continue
    }
    const remainingBudget = MAX_ARCHIVE_TOTAL_BYTES - totalUncompressedBytes
    const inspected = await readEntryWithinLimit(
      entry,
      Math.min(MAX_ARCHIVE_ENTRY_BYTES, remainingBudget),
      false,
    )
    if (inspected === null) {
      return false
    }
    totalUncompressedBytes += inspected.byteLength
  }
  return true
}

export async function readInventoryWorkbook(input: unknown): Promise<InventoryWorkbookResult> {
  const workbookPath = WorkbookPathSchema.safeParse(input)
  if (!workbookPath.success) {
    return { ok: false, error: { kind: "invalid_path" } }
  }

  let boundedArchive: JSZip | null = null
  let workbookBytes: Uint8Array
  try {
    if ((await stat(workbookPath.data)).size > MAX_WORKBOOK_BYTES) {
      return { ok: false, error: { kind: "unreadable_workbook" } }
    }
    workbookBytes = await readFile(workbookPath.data)
    if (workbookBytes.byteLength > MAX_WORKBOOK_BYTES) {
      return { ok: false, error: { kind: "unreadable_workbook" } }
    }
    if (workbookBytes[0] === 0x50 && workbookBytes[1] === 0x4b) {
      if (!archiveIsWithinLimits(workbookBytes)) {
        return { ok: false, error: { kind: "unreadable_workbook" } }
      }
      boundedArchive = await JSZip.loadAsync(workbookBytes)
      if (!(await archiveStreamsAreWithinLimits(boundedArchive))) {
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
        const inspected = await readEntryWithinLimit(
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
        values.push(cell.text)
      })
      table.push(values)
    })
    const result = parseInventoryTable(table)
    if (result.ok) {
      return { kind: "match", rows: result.rows, sheetName: sheet.name }
    }

    switch (result.error.kind) {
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

  return { ok: true, rows: match.rows, sheetName: match.sheetName }
}
