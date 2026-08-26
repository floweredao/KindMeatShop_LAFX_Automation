import { resolve } from "node:path"
import type { Temporal } from "@js-temporal/polyfill"
import type { ExpiryDecision } from "./expiry-policy.ts"
import { EXPIRY_REPLACEMENT_STATUS } from "./expiry-policy.ts"
import type { InventoryRow } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelPatch } from "./label-patch.ts"
import { calculateDateOnlyExpiry, type LabelDatePolicy } from "./label-processing-policy.ts"
import type { PatchedLabelEditFailureReason } from "./patched-label-preparation.ts"

export type ValidationSelection =
  | {
      readonly excludedRelativePaths: readonly string[]
      readonly kind: "bulk"
      readonly listedRelativePaths?: readonly string[]
    }
  | { readonly kind: "individual"; readonly labelPath: string }

export type DateOnlyLabel =
  | {
      readonly kind: "cold_storage"
      readonly partName: string
      readonly relativePath: string
    }
  | {
      readonly kind: "missing_history_number"
      readonly partName: string
      readonly relativePath: string
      readonly sourceRow: number
    }
  | {
      readonly kind: "not_in_inventory"
      readonly partName: string
      readonly relativePath: string
    }

export type ValidationNotice = {
  readonly daysRemaining: number
  readonly historyNumber: string
  readonly maximumExpiry: Temporal.PlainDate
  readonly message: string
  readonly partName: string
  readonly practicalExpiry: Temporal.PlainDate
  readonly severity: "expired" | "warning"
  readonly sourceRow: number
}

export type ValidationFileFailure = {
  readonly reason:
    | PatchedLabelEditFailureReason
    | "history_lookup_failed"
    | "history_number_not_registered"
    | "maximum_expiry_too_close"
  readonly relativePath: string
}

export type SelectedLabelsResult =
  | { readonly labels: readonly LabelFile[]; readonly ok: true }
  | {
      readonly ok: false
      readonly reason:
        | "excluded_label_not_in_folder"
        | "individual_label_not_in_folder"
        | "label_inventory_changed"
    }

export function selectValidationLabels(
  labels: readonly LabelFile[],
  selection: ValidationSelection,
): SelectedLabelsResult {
  if (selection.kind === "bulk") {
    if (selection.listedRelativePaths !== undefined) {
      const listedPaths = new Set(selection.listedRelativePaths)
      const scannedPaths = new Set(labels.map((label) => label.relativePath))
      if (
        listedPaths.size !== selection.listedRelativePaths.length ||
        listedPaths.size !== scannedPaths.size ||
        [...listedPaths].some((relativePath) => !scannedPaths.has(relativePath))
      ) {
        return { ok: false, reason: "label_inventory_changed" }
      }
    }
    const excludedPaths = new Set(selection.excludedRelativePaths)
    if (
      [...excludedPaths].some(
        (relativePath) => !labels.some((label) => label.relativePath === relativePath),
      )
    ) {
      return { ok: false, reason: "excluded_label_not_in_folder" }
    }
    return {
      labels: labels.filter((label) => !excludedPaths.has(label.relativePath)),
      ok: true,
    }
  }
  const selectedPath = resolve(selection.labelPath)
  const label = labels.find((candidate) => resolve(candidate.absolutePath) === selectedPath)
  return label === undefined
    ? { ok: false, reason: "individual_label_not_in_folder" }
    : { labels: [label], ok: true }
}

export function createDateOnlyPatch(
  label: LabelFile,
  manufacturingDate: Temporal.PlainDate,
  policy: LabelDatePolicy,
): LabelPatch {
  return {
    label,
    values: {
      kind: "dates",
      manufacturingDate,
      practicalExpiry: calculateDateOnlyExpiry(manufacturingDate, policy),
    },
  }
}

function noticeMessage(partName: string, historyNumber: string, daysRemaining: number): string {
  if (daysRemaining < 0) {
    return `${partName}(${historyNumber}), 최대 소비기한 ${Math.abs(daysRemaining)}일 지남`
  }
  if (daysRemaining === 0) {
    return `${partName}(${historyNumber}), 최대 소비기한 0일 남음`
  }
  return `${partName}(${historyNumber}), 최대 소비기한 ${daysRemaining}일 남음`
}

export function createReplacementNotice(
  row: Omit<InventoryRow, "historyNumber"> & { readonly historyNumber: string },
  decision: ExpiryDecision,
): ValidationNotice | null {
  if (decision.replacementStatus === EXPIRY_REPLACEMENT_STATUS.none) {
    return null
  }
  const historyNumber = String(row.historyNumber)
  const partName = String(row.productName)
  return {
    daysRemaining: decision.daysRemaining,
    historyNumber,
    maximumExpiry: decision.maximumExpiry,
    message: noticeMessage(partName, historyNumber, decision.daysRemaining),
    partName,
    practicalExpiry: decision.practicalExpiry,
    severity:
      decision.replacementStatus === EXPIRY_REPLACEMENT_STATUS.expired ? "expired" : "warning",
    sourceRow: row.sourceRow,
  }
}
