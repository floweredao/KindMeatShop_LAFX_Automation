import { resolve } from "node:path"
import type { Temporal } from "@js-temporal/polyfill"
import type { ExpiryDecision, PeriodEnd } from "./expiry-policy.ts"
import { EXPIRY_REPLACEMENT_STATUS } from "./expiry-policy.ts"
import type { HistoryProvider } from "./history-provider-routing.ts"
import type { LabelFile } from "./label-inventory.ts"
import type { PatchedLabelEditFailureReason } from "./patched-label-preparation.ts"
import type { PrintedDurationFailureReason } from "./printed-duration.ts"
import type { InventoryHistoryChoice } from "./product-mapping.ts"

export type HistoryCandidateChoice = InventoryHistoryChoice & {
  readonly productMappingKey: string
}

export type HistoryChoiceRequired = {
  readonly relativePath: string
  readonly productMappingKey: string
  readonly candidateHistoryNumbers: readonly string[]
  readonly options: readonly {
    readonly historyNumber: string
    readonly slaughterStartDate: string
    readonly slaughterEndDate: string | null
  }[]
}

export type ValidationSelection =
  | {
      readonly excludedRelativePaths: readonly string[]
      readonly kind: "bulk"
      readonly listedRelativePaths?: readonly string[]
    }
  | { readonly kind: "individual"; readonly labelPath: string }

export type LabelHistorySource = {
  /** Present only when the expiry period end did not come straight from the label's dates. */
  readonly expiryRule?: {
    readonly note: "default_rule" | "template_rule_over_label"
    readonly periodEnd: PeriodEnd
  }
  readonly relativePath: string
  /** A number typed into the label by hand that a newer verified number replaced. */
  readonly replacedManualHistoryNumber?: string
  readonly source: "adoption" | "embedded" | "external" | "xlsx"
}

/**
 * A provider-validated per-path decision. `blocked` is authoritative: the label
 * must never reach a patch, so a rejected provenance verdict cannot publish.
 */
export type EffectiveHistoryDecision =
  | {
      readonly historyNumber: string
      readonly kind: "resolved"
      readonly replacedManualHistoryNumber?: string
      readonly source: LabelHistorySource["source"]
    }
  | {
      readonly kind: "blocked"
      readonly reason: "history_number_not_registered" | "invalid_history_number"
    }

export type ValidationNotice = {
  readonly daysRemaining: number
  readonly historyNumber: string
  readonly maximumExpiry: Temporal.PlainDate
  readonly message: string
  readonly partName: string
  readonly practicalExpiry: Temporal.PlainDate
  readonly severity: "expired" | "warning"
  readonly sourceRow?: number
}

/** Per-label provenance verdicts that skip one label instead of blocking the run. */
export type LabelSkipReason =
  | "ambiguous_slaughter_dates"
  | "history_lookup_failed"
  | "history_number_other_product"
  | "label_content_changed"
  | "label_deleted"
  | "label_history_scope_changed"
  | "label_not_registered"
  | "label_read_only"
  | "label_species_conflict"

export type ValidationFileFailure = {
  readonly historyNumber?: string
  readonly historySource?: LabelHistorySource["source"]
  readonly provider?: HistoryProvider
  readonly reason:
    | LabelSkipReason
    | PatchedLabelEditFailureReason
    | PrintedDurationFailureReason
    | "history_number_not_registered"
    | "manufacturing_before_slaughter"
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

function noticeMessage(partName: string, historyNumber: string, daysRemaining: number): string {
  if (daysRemaining < 0) {
    return `${partName}(${historyNumber}), 최대 소비기한 ${Math.abs(daysRemaining)}일 지남`
  }
  if (daysRemaining === 0) {
    return `${partName}(${historyNumber}), 최대 소비기한 오늘 끝남`
  }
  return `${partName}(${historyNumber}), 최대 소비기한 ${daysRemaining}일 남음`
}

export function createReplacementNotice(
  row: {
    readonly historyNumber: string
    readonly partName: string
    readonly sourceRow?: number
  },
  decision: ExpiryDecision,
): ValidationNotice | null {
  if (decision.replacementStatus === EXPIRY_REPLACEMENT_STATUS.none) {
    return null
  }
  const historyNumber = String(row.historyNumber)
  const partName = row.partName
  const notice: ValidationNotice = {
    daysRemaining: decision.daysRemaining,
    historyNumber,
    maximumExpiry: decision.maximumExpiry,
    message: noticeMessage(partName, historyNumber, decision.daysRemaining),
    partName,
    practicalExpiry: decision.practicalExpiry,
    severity:
      decision.replacementStatus === EXPIRY_REPLACEMENT_STATUS.expired ? "expired" : "warning",
  }
  return row.sourceRow === undefined ? notice : { ...notice, sourceRow: row.sourceRow }
}
