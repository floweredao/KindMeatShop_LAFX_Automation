import type JSZip from "jszip"

const CELL_TAG_PATTERN = /<(?:[A-Za-z_][\w.-]*:)?c(?:\s[^>]*)?>/gu
const CELL_REFERENCE_PATTERN = /\sr="\$?([A-Z]{1,3})\$?(\d+)"/u
const DIMENSION_PATTERN =
  /<(?:[A-Za-z_][\w.-]*:)?dimension(?:\s[^>]*)?\sref="([^"]+)"(?:\s[^>]*)?\/?>/u
const DIMENSION_REFERENCE_PATTERN = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/u
const ROW_TAG_PATTERN = /<(?:[A-Za-z_][\w.-]*:)?row(?:\s[^>]*)?>/gu
const ROW_REFERENCE_PATTERN = /\sr="(\d+)"/u
const SHEET_DATA_PATTERN =
  /<(?:[A-Za-z_][\w.-]*:)?sheetData(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?sheetData>/u
const WORKSHEET_TAG_PATTERN = /<(?:[A-Za-z_][\w.-]*:)?worksheet(?:\s|>)/u

function columnNumber(column: string): number {
  let value = 0
  for (const character of column) {
    value = value * 26 + (character.codePointAt(0) ?? 64) - 64
  }
  return value
}

function extentIsWithinBudget(maximumColumn: number, maximumRow: number, maximumCells: number) {
  return (
    maximumColumn > 0 &&
    Number.isSafeInteger(maximumRow) &&
    maximumRow > 0 &&
    maximumRow <= Math.floor(maximumCells / maximumColumn)
  )
}

function referencesAreWithinBudget(xml: string, maximumCells: number): boolean {
  const sheetData = SHEET_DATA_PATTERN.exec(xml)?.[1] ?? ""
  const cellTags = sheetData.match(CELL_TAG_PATTERN)
  if (cellTags !== null && cellTags.length > maximumCells) {
    return false
  }

  let maximumColumn = 0
  let maximumRow = 0
  const dimension = DIMENSION_PATTERN.exec(xml)?.[1]
  if (dimension !== undefined) {
    const match = DIMENSION_REFERENCE_PATTERN.exec(dimension)
    if (match === null) {
      return false
    }
    const column = match[3] ?? match[1]
    const rowText = match[4] ?? match[2]
    if (column === undefined || rowText === undefined) {
      return false
    }
    maximumColumn = Math.max(maximumColumn, columnNumber(column))
    maximumRow = Math.max(maximumRow, Number(rowText))
    if (!extentIsWithinBudget(maximumColumn, maximumRow, maximumCells)) {
      return false
    }
  }

  for (const tag of cellTags ?? []) {
    const match = CELL_REFERENCE_PATTERN.exec(tag)
    if (match === null) continue
    maximumColumn = Math.max(maximumColumn, columnNumber(match[1] ?? ""))
    maximumRow = Math.max(maximumRow, Number(match[2]))
    if (!extentIsWithinBudget(maximumColumn, maximumRow, maximumCells)) {
      return false
    }
  }
  for (const tag of sheetData.match(ROW_TAG_PATTERN) ?? []) {
    const match = ROW_REFERENCE_PATTERN.exec(tag)
    if (match === null) continue
    maximumColumn = Math.max(maximumColumn, 1)
    maximumRow = Math.max(maximumRow, Number(match[1]))
    if (!extentIsWithinBudget(maximumColumn, maximumRow, maximumCells)) {
      return false
    }
  }
  return true
}

export async function workbookWorksheetsFitCellBudget(
  archive: JSZip,
  maximumCells: number,
): Promise<boolean> {
  for (const entry of Object.values(archive.files)) {
    if (entry.dir || !entry.name.startsWith("xl/") || !entry.name.endsWith(".xml")) {
      continue
    }
    const xml = await entry.async("string")
    if (WORKSHEET_TAG_PATTERN.test(xml) && !referencesAreWithinBudget(xml, maximumCells)) {
      return false
    }
  }
  return true
}
