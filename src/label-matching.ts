import type { HistoryNumber, InventoryRow } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"
import { labelSpecies } from "./label-species.ts"
import {
  type MappingRequired,
  type ProductMappingBinding,
  selectInventoryCandidate,
} from "./product-mapping.ts"

export type { MappingRequired } from "./product-mapping.ts"

export type MatchedInventoryRow = Omit<InventoryRow, "historyNumber"> & {
  readonly historyNumber: HistoryNumber
}

/** A history candidate, not an instruction to publish: group by label and verify periods first. */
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

export type LabelMatchError =
  | {
      readonly kind: "ambiguous_product_mapping"
      readonly partName: string
      readonly relativePath: string
      readonly sourceRows: readonly number[]
    }
  | {
      readonly kind: "label_species_conflict"
      readonly partName: string
      readonly relativePath: string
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

export function matchLabelsToInventory(
  labels: readonly LabelFile[],
  inventoryRows: readonly InventoryRow[],
  bindings: readonly ProductMappingBinding[] = [],
  workspaceId?: string,
): LabelMatchResult {
  const matches: LabelMatch[] = []
  const fallbackLabels: FallbackLabel[] = []
  const mappingRequired: MappingRequired[] = []
  const skippedLabels: SkippedLabel[] = []
  const unmatchedLabels: LabelFile[] = []
  for (const label of labels) {
    const species = labelSpecies(label)
    if (species === "conflict") {
      return {
        ok: false,
        error: {
          kind: "label_species_conflict",
          partName: label.partName,
          relativePath: label.relativePath,
        },
      }
    }
    const selection = selectInventoryCandidate(label, species, inventoryRows, bindings, workspaceId)
    switch (selection.kind) {
      case "mapping_required":
        mappingRequired.push(selection.mapping)
        continue
      case "no_candidate":
        unmatchedLabels.push(label)
        fallbackLabels.push({
          label,
          partName: label.partName,
          reason: "no_candidate",
          relativePath: label.relativePath,
        })
        continue
      case "selected":
        break
      default: {
        const unreachable: never = selection
        return unreachable
      }
    }
    const registered = selection.inventories.filter((row) => row.historyNumber !== null)
    for (const selected of selection.inventories) {
      if (selected.historyNumber === null) {
        // A blank duplicate row never introduces embedded history beside registered XLSX lots.
        if (registered.length > 0) continue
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
      } else {
        matches.push({ inventory: { ...selected, historyNumber: selected.historyNumber }, label })
      }
    }
  }
  return { fallbackLabels, mappingRequired, matches, ok: true, skippedLabels, unmatchedLabels }
}
