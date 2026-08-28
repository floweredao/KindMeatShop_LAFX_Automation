import { z } from "zod"

const REQUIRED_HEADERS = ["품목", "상품명", "원산지", "이력번호"] as const
const TableCellSchema = z.union([z.string(), z.number().int().safe(), z.null()])
const TableSchema = z.array(z.array(TableCellSchema)).min(1)
const ProductCategorySchema = z.string().min(1).brand("ProductCategory")
const ProductNameSchema = z.string().min(1).brand("ProductName")
const OriginSchema = z.string().min(1).brand("Origin")
const HistoryNumberSchema = z.string().min(1).brand("HistoryNumber")

type TableCell = z.infer<typeof TableCellSchema>

export type ProductCategory = z.infer<typeof ProductCategorySchema>
export type ProductName = z.infer<typeof ProductNameSchema>
export type Origin = z.infer<typeof OriginSchema>
export type HistoryNumber = z.infer<typeof HistoryNumberSchema>

export type InventoryRow = {
  readonly category: ProductCategory
  readonly historyNumber: HistoryNumber | null
  readonly origin: Origin
  readonly productName: ProductName
  readonly sourceRow: number
}

export type InventoryTableError =
  | { readonly kind: "ambiguous_header"; readonly sourceRows: readonly number[] }
  | { readonly kind: "duplicate_header"; readonly header: string }
  | { readonly kind: "header_not_found"; readonly missingHeaders: readonly string[] }
  | { readonly field: string; readonly kind: "invalid_row"; readonly sourceRow: number }
  | { readonly kind: "invalid_table" }

export type InventoryTableResult =
  | { readonly ok: true; readonly rows: readonly InventoryRow[] }
  | { readonly ok: false; readonly error: InventoryTableError }

export function parseHistoryNumber(input: unknown): HistoryNumber | null {
  const parsed = HistoryNumberSchema.safeParse(input)
  return parsed.success ? parsed.data : null
}

function normalizeCell(value: TableCell | undefined): string {
  if (value === null || value === undefined) {
    return ""
  }

  return String(value).normalize("NFKC").trim().replace(/\s+/gu, " ")
}

export function parseInventoryTable(input: unknown): InventoryTableResult {
  const parsedTable = TableSchema.safeParse(input)
  if (!parsedTable.success) {
    return { ok: false, error: { kind: "invalid_table" } }
  }

  const normalizedRows = parsedTable.data.map((row) => row.map(normalizeCell))
  const headerScores = normalizedRows.map((row, rowIndex) => ({
    rowIndex,
    score: REQUIRED_HEADERS.filter((header) => row.includes(header)).length,
  }))
  const maximumScore = Math.max(...headerScores.map(({ score }) => score))
  const tiedHeaderRows = headerScores.filter(({ score }) => score === maximumScore)

  if (maximumScore === 0) {
    return {
      ok: false,
      error: { kind: "header_not_found", missingHeaders: REQUIRED_HEADERS },
    }
  }

  if (tiedHeaderRows.length > 1) {
    return {
      ok: false,
      error: {
        kind: "ambiguous_header",
        sourceRows: tiedHeaderRows.map(({ rowIndex }) => rowIndex + 1),
      },
    }
  }

  const headerCandidate = tiedHeaderRows[0]
  if (headerCandidate === undefined) {
    return { ok: false, error: { kind: "invalid_table" } }
  }

  const headerRow = normalizedRows[headerCandidate.rowIndex]
  if (headerRow === undefined) {
    return { ok: false, error: { kind: "invalid_table" } }
  }

  for (const header of REQUIRED_HEADERS) {
    if (headerRow.filter((cell) => cell === header).length > 1) {
      return { ok: false, error: { kind: "duplicate_header", header } }
    }
  }

  const missingHeaders = REQUIRED_HEADERS.filter((header) => !headerRow.includes(header))
  if (missingHeaders.length > 0) {
    return { ok: false, error: { kind: "header_not_found", missingHeaders } }
  }

  const categoryColumn = headerRow.indexOf("품목")
  const productNameColumn = headerRow.indexOf("상품명")
  const originColumn = headerRow.indexOf("원산지")
  const historyNumberColumn = headerRow.indexOf("이력번호")
  /** Parsed row accumulator. Mutation is its documented purpose. */
  const inventoryRows: InventoryRow[] = []

  for (const [offset, row] of normalizedRows.slice(headerCandidate.rowIndex + 1).entries()) {
    const sourceRow = headerCandidate.rowIndex + offset + 2
    const categoryText = row[categoryColumn] ?? ""
    const productNameText = row[productNameColumn] ?? ""
    const originText = row[originColumn] ?? ""
    const historyNumberText = row[historyNumberColumn] ?? ""

    if (
      categoryText.length === 0 &&
      productNameText.length === 0 &&
      originText.length === 0 &&
      historyNumberText.length === 0
    ) {
      continue
    }

    const category = ProductCategorySchema.safeParse(categoryText)
    if (!category.success) {
      return { ok: false, error: { field: "품목", kind: "invalid_row", sourceRow } }
    }

    const productName = ProductNameSchema.safeParse(productNameText)
    if (!productName.success) {
      return { ok: false, error: { field: "상품명", kind: "invalid_row", sourceRow } }
    }

    const origin = OriginSchema.safeParse(originText)
    if (!origin.success) {
      return { ok: false, error: { field: "원산지", kind: "invalid_row", sourceRow } }
    }

    inventoryRows.push({
      category: category.data,
      historyNumber:
        historyNumberText.length === 0 ? null : HistoryNumberSchema.parse(historyNumberText),
      origin: origin.data,
      productName: productName.data,
      sourceRow,
    })
  }

  return { ok: true, rows: inventoryRows }
}
