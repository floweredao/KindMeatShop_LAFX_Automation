import type { HistoryNumber, InventoryRow } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"

export type MatchedInventoryRow = Omit<InventoryRow, "historyNumber"> & {
  readonly historyNumber: HistoryNumber
}

export type LabelMatch = {
  readonly inventory: MatchedInventoryRow
  readonly label: LabelFile
}

export type SkippedLabel = {
  readonly kind: "missing_history_number"
  readonly partName: string
  readonly relativePath: string
  readonly sourceRow: number
}

export type LabelMatchError = {
  readonly kind: "ambiguous_product_mapping"
  readonly partName: string
  readonly relativePath: string
  readonly sourceRows: readonly number[]
}

export type LabelMatchResult =
  | {
      readonly matches: readonly LabelMatch[]
      readonly ok: true
      readonly skippedLabels: readonly SkippedLabel[]
      readonly unmatchedLabels: readonly LabelFile[]
    }
  | { readonly ok: false; readonly error: LabelMatchError }

function normalizePartKey(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/\s*\d+(?:[.,]\d+)?\s*(?:kg|g)\s*$/iu, "")
    .replace(/\s+/gu, "")
    .toLocaleLowerCase("ko-KR")
}

export function matchLabelsToInventory(
  labels: readonly LabelFile[],
  inventoryRows: readonly InventoryRow[],
): LabelMatchResult {
  const matches: LabelMatch[] = []
  const skippedLabels: SkippedLabel[] = []
  const unmatchedLabels: LabelFile[] = []
  for (const label of labels) {
    const partKey = normalizePartKey(label.partName)
    const candidates = inventoryRows.filter(
      (inventory) => normalizePartKey(inventory.productName) === partKey,
    )
    const candidate = candidates.at(0)
    if (candidate === undefined) {
      unmatchedLabels.push(label)
      continue
    }
    if (candidates.length > 1) {
      return {
        ok: false,
        error: {
          kind: "ambiguous_product_mapping",
          partName: label.partName,
          relativePath: label.relativePath,
          sourceRows: candidates.map((inventory) => inventory.sourceRow),
        },
      }
    }
    if (candidate.historyNumber === null) {
      skippedLabels.push({
        kind: "missing_history_number",
        partName: label.partName,
        relativePath: label.relativePath,
        sourceRow: candidate.sourceRow,
      })
      continue
    }

    matches.push({
      inventory: { ...candidate, historyNumber: candidate.historyNumber },
      label,
    })
  }

  return { ok: true, matches, skippedLabels, unmatchedLabels }
}
