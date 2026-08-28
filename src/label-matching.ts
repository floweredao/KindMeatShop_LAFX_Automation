import type { HistoryNumber, InventoryRow } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"
import { inventoryCategorySpecies, labelSpecies } from "./label-species.ts"
import {
  type MappingRequired,
  type ProductMappingBinding,
  selectInventoryCandidate,
} from "./product-mapping.ts"

export type { MappingRequired } from "./product-mapping.ts"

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

export type FallbackLabel = {
  readonly label: LabelFile
  readonly partName: string
  readonly reason: "missing_history_number" | "no_candidate" | "species_mismatch"
  readonly relativePath: string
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
      readonly fallbackLabels: readonly FallbackLabel[]
      readonly mappingRequired: readonly MappingRequired[]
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

const SHOP_PRODUCT_ALIASES = [
  {
    categoryKeys: ["수입소고기"],
    labelKey: "호주갈비살",
    originKey: "호주산",
    productKey: "호주산소갈비살",
  },
  {
    categoryKeys: ["수입소고기"],
    labelKey: "호주앞다리살",
    originKey: "호주산",
    productKey: "소앞다리살",
    requiresNonCold: true,
  },
  { categoryKeys: ["수입소고기"], labelKey: "수입스지", productKey: "스지" },
  { categoryKeys: ["수입소고기"], labelKey: "알꼬리", productKey: "소알꼬리" },
  {
    categoryKeys: ["소고기", "수입소고기"],
    labelKey: "선물세트la갈비",
    productKey: "la갈비",
  },
  {
    categoryKeys: ["소고기", "수입소고기"],
    labelKey: "선물세트소찜갈비",
    productKey: "소찜갈비",
  },
] as const

function isRequestedShopAlias(
  label: LabelFile,
  labelKey: string,
  inventory: InventoryRow,
): boolean {
  const categoryKey = normalizePartKey(inventory.category)
  const originKey = normalizePartKey(inventory.origin)
  const productKey = normalizePartKey(inventory.productName)
  return SHOP_PRODUCT_ALIASES.some(
    (alias) =>
      alias.labelKey === labelKey &&
      alias.productKey === productKey &&
      alias.categoryKeys.some((candidate) => candidate === categoryKey) &&
      (!("originKey" in alias) || alias.originKey === originKey) &&
      (!("requiresNonCold" in alias) ||
        !label.relativePath
          .normalize("NFKC")
          .split(/[\\/]+/u)
          .includes("냉장")),
  )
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

function inventoryMatchesLabel(
  label: LabelFile,
  labelKey: string,
  inventory: InventoryRow,
): boolean {
  return (
    normalizePartKey(inventory.productName) === labelKey ||
    isRequestedShopAlias(label, labelKey, inventory) ||
    isQualifiedImportedBeefAlias(labelKey, inventory) ||
    isUnqualifiedImportedPorkAlias(labelKey, inventory)
  )
}

export function matchLabelsToInventory(
  labels: readonly LabelFile[],
  inventoryRows: readonly InventoryRow[],
  bindings: readonly ProductMappingBinding[] = [],
): LabelMatchResult {
  const matches: LabelMatch[] = []
  const fallbackLabels: FallbackLabel[] = []
  const mappingRequired: MappingRequired[] = []
  const skippedLabels: SkippedLabel[] = []
  const unmatchedLabels: LabelFile[] = []
  for (const label of labels) {
    const partKey = normalizePartKey(label.partName)
    const species = labelSpecies(label)
    const rawCandidates = inventoryRows.filter((inventory) =>
      inventoryMatchesLabel(label, partKey, inventory),
    )
    const candidates =
      species === "unknown"
        ? rawCandidates
        : species === "conflict"
          ? []
          : rawCandidates.filter(
              (inventory) => inventoryCategorySpecies(inventory.category) === species,
            )
    const candidate = candidates.at(0)
    if (candidate === undefined) {
      unmatchedLabels.push(label)
      fallbackLabels.push({
        label,
        partName: label.partName,
        reason: rawCandidates.length === 0 ? "no_candidate" : "species_mismatch",
        relativePath: label.relativePath,
      })
      continue
    }
    if (candidates.length > 1) {
      const selection = selectInventoryCandidate(label, species, candidates, bindings)
      if (selection.kind === "duplicate") {
        return {
          ok: false,
          error: {
            kind: "ambiguous_product_mapping",
            partName: label.partName,
            relativePath: label.relativePath,
            sourceRows: selection.sourceRows,
          },
        }
      }
      if (selection.kind === "mapping_required") {
        mappingRequired.push(selection.mapping)
        continue
      }
      const selected = selection.inventory
      if (selected.historyNumber === null) {
        skippedLabels.push({
          kind: "missing_history_number",
          partName: label.partName,
          relativePath: label.relativePath,
          sourceRow: selected.sourceRow,
        })
        fallbackLabels.push({
          label,
          partName: label.partName,
          reason: "missing_history_number",
          relativePath: label.relativePath,
        })
        continue
      }
      matches.push({
        inventory: { ...selected, historyNumber: selected.historyNumber },
        label,
      })
      continue
    }
    if (candidate.historyNumber === null) {
      skippedLabels.push({
        kind: "missing_history_number",
        partName: label.partName,
        relativePath: label.relativePath,
        sourceRow: candidate.sourceRow,
      })
      fallbackLabels.push({
        label,
        partName: label.partName,
        reason: "missing_history_number",
        relativePath: label.relativePath,
      })
      continue
    }

    matches.push({
      inventory: { ...candidate, historyNumber: candidate.historyNumber },
      label,
    })
  }

  return { fallbackLabels, mappingRequired, matches, ok: true, skippedLabels, unmatchedLabels }
}
