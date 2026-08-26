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

function isQualifiedImportedBeefAlias(labelKey: string, inventory: InventoryRow): boolean {
  if (normalizePartKey(inventory.category) !== "수입소고기") {
    return false
  }
  const originKey = normalizePartKey(inventory.origin)
  const productKey = normalizePartKey(inventory.productName)
  const labelPrefix = `${originKey}소`
  if (
    originKey.length === 0 ||
    !productKey.startsWith(originKey) ||
    !labelKey.startsWith(labelPrefix)
  ) {
    return false
  }
  const labelCut = labelKey.slice(labelPrefix.length)
  const productCut = productKey.slice(originKey.length)
  return labelCut.length > 0 && labelCut === productCut
}

function isUnqualifiedImportedPorkAlias(labelKey: string, inventory: InventoryRow): boolean {
  if (normalizePartKey(inventory.category) !== "수입돼지고기") {
    return false
  }
  const importedPrefix = "수입"
  const productKey = normalizePartKey(inventory.productName)
  return (
    productKey.startsWith(importedPrefix) && productKey.slice(importedPrefix.length) === labelKey
  )
}

function inventoryMatchesLabel(labelKey: string, inventory: InventoryRow): boolean {
  return (
    normalizePartKey(inventory.productName) === labelKey ||
    isQualifiedImportedBeefAlias(labelKey, inventory) ||
    isUnqualifiedImportedPorkAlias(labelKey, inventory)
  )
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
    const candidates = inventoryRows.filter((inventory) =>
      inventoryMatchesLabel(partKey, inventory),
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
