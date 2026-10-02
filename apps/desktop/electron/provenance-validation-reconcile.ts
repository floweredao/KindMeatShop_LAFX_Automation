import type { LabelFile } from "../../../src/label-inventory.ts"
import type { SlaughterPeriod } from "../../../src/meatwatch-gateway.ts"
import type { InventoryHistoryChoice } from "../../../src/product-mapping.ts"
import { reconcileProvenance } from "../../../src/provenance-reconciliation.ts"
import type { EffectiveHistoryDecision, LabelSkipReason } from "../../../src/validation-plan.ts"
import type { LedgerAdoption, LedgerObservation } from "./provenance-ledger.ts"
import type { LedgerHistoryCandidate } from "./provenance-ledger-contracts.ts"
import type { ProvenanceReviewItem } from "./provenance-validation-contract.ts"
import type {
  LabelObservation,
  ProvenanceBlockedReason,
  ProvenanceSafetyIssue,
  XlsxSelection,
} from "./provenance-validation-observations.ts"

type ResolvedHistoryDecision = Extract<EffectiveHistoryDecision, { readonly kind: "resolved" }>

export type LabelEntry = {
  readonly adoption: LedgerAdoption | null
  readonly latestPublished: LedgerHistoryCandidate | null
  readonly label: LabelFile
  readonly observation: LabelObservation
  readonly original: {
    readonly byteLength: number
    readonly contentSha256: string
    readonly historyNumber: string | null
  }
  readonly xlsx: XlsxSelection
}

export type DecisionContext = {
  readonly xlsxHistoryChoice?: InventoryHistoryChoice
  readonly ambiguous: boolean
  readonly baseline: LedgerObservation | null
  readonly correction: string | null
  readonly entry: LabelEntry
  readonly providerVerification: "invalid" | "unavailable" | "verified"
  readonly periods: ReadonlyMap<string, SlaughterPeriod>
  readonly workspace: { readonly rootIdentity: string; readonly workspaceId: string }
}

export type LabelDecision =
  | {
      readonly kind: "history_choice_required"
      readonly historyNumbers: readonly string[]
      readonly candidateHistoryNumbers: readonly string[]
      readonly productMappingKey: string
    }
  | {
      readonly issue?: ProvenanceSafetyIssue
      readonly kind: "blocked"
      readonly reason: ProvenanceBlockedReason
    }
  | {
      readonly kind: "skipped"
      readonly reason: "history_number_not_registered" | "invalid_history_number"
    }
  | {
      /** The run-level verdict a fail-closed (legacy output) run reports instead. */
      readonly blocked: ProvenanceBlockedReason
      readonly issue?: ProvenanceSafetyIssue
      readonly kind: "excluded"
      readonly reason: LabelSkipReason
    }
  | { readonly item: ProvenanceReviewItem; readonly kind: "review" }
  | {
      readonly decision: ResolvedHistoryDecision
      readonly kind: "resolved"
      readonly reconciledSource:
        | "active_adoption"
        | "app_recorded"
        | "embedded"
        | "external_edit"
        | "xlsx"
      readonly transition: "absorb" | "create" | "none" | "supersede"
    }

const EFFECTIVE_SOURCE = {
  active_adoption: "adoption",
  app_recorded: "adoption",
  embedded: "embedded",
  external_edit: "external",
  xlsx: "xlsx",
} as const satisfies Record<string, ResolvedHistoryDecision["source"]>

type ReconciliationBlockedReason =
  | "adoption_scope_changed"
  | "ambiguous_slaughter_dates"
  | "ambiguous_product_identity"
  | "inconsistent_byte_audit"
  | "membership_mismatch"
  | "missing_history_number"
  | "missing_product_identity"
  | "partial_observation"
  | "provider_invalid"
  | "provider_unavailable"
  | "source_race"
  | "unsafe_byte_scope"
  | "wrong_root"

/** Record-level verdicts stay per label so one bad label or number cannot fail the batch. */
function labelLevelVerdict(
  reason: ReconciliationBlockedReason,
): LabelSkipReason | "history_number_not_registered" | "invalid_history_number" | null {
  switch (reason) {
    case "missing_history_number":
      return "invalid_history_number"
    case "provider_invalid":
      return "history_number_not_registered"
    case "provider_unavailable":
      return "history_lookup_failed"
    case "unsafe_byte_scope":
      return "label_content_changed"
    case "adoption_scope_changed":
      return "label_history_scope_changed"
    case "ambiguous_slaughter_dates":
      return "ambiguous_slaughter_dates"
    default:
      return null
  }
}

export function decideLabel(context: DecisionContext): LabelDecision {
  const { entry } = context
  const observation = entry.observation
  if (observation.structuralFingerprint === null) {
    return {
      blocked: "unsafe_byte_scope",
      issue: observation.safetyIssue ?? {
        changeKind: "structure_changed",
        relativePath: observation.relativePath,
      },
      kind: "excluded",
      reason: "label_content_changed",
    }
  }
  const adoption = entry.adoption
  const correction = context.correction
  // Without a committed baseline the immutable original is the reference, so an
  // edit that only exists in the current root is still recognised as external.
  const baseline =
    context.baseline === null || context.baseline.structuralFingerprint === null
      ? {
          contentSha256: entry.original.contentSha256,
          historyNumber: entry.original.historyNumber,
          productMappingKey: observation.productMappingKey,
          relativePath: observation.relativePath,
          role: "field_current" as const,
          structuralFingerprint: observation.structuralFingerprint,
        }
      : {
          contentSha256: context.baseline.contentSha256,
          historyNumber: context.baseline.historyNumber,
          productMappingKey: context.baseline.productMappingKey,
          relativePath: context.baseline.relativePath,
          role: "field_current" as const,
          structuralFingerprint: context.baseline.structuralFingerprint,
        }
  const outcome = reconcileProvenance({
    activeAdoption:
      adoption === null
        ? null
        : {
            adoptedHistoryNumber: adoption.adoptedHistoryNumber,
            fieldSha256: adoption.fieldSha256,
            productMappingKey: adoption.productMappingKey,
            resolvedXlsxHistoryNumber: adoption.resolvedXlsxHistoryNumber,
            status: "active",
            structuralFingerprint: adoption.structuralFingerprint,
          },
    appCorrection: correction === null ? null : { historyNumber: correction },
    baseline,
    // The byte audit compares against the immutable original, not the last output.
    byteAudit:
      observation.byteAudit === "unchanged" && baseline.contentSha256 !== observation.contentSha256
        ? "editable_fields_only"
        : observation.byteAudit,
    latestPublished: entry.latestPublished,
    current: {
      contentSha256: observation.contentSha256,
      historyNumber: observation.historyNumber,
      productMappingKey: observation.productMappingKey,
      relativePath: observation.relativePath,
      role: "field_current",
      structuralFingerprint: observation.structuralFingerprint,
    },
    productIdentity: context.ambiguous ? "ambiguous" : "unambiguous",
    providerVerification: context.providerVerification,
    slaughterPeriods: Object.fromEntries(
      [...context.periods].map(([history, period]) => [
        history,
        {
          startDate: period.startDate.toString(),
          endDate: period.endDate?.toString() ?? null,
        },
      ]),
    ),
    sourceConsistency: "stable",
    workspace: {
      kind: "trusted",
      rootIdentity: context.workspace.rootIdentity,
      workspaceId: context.workspace.workspaceId,
    },
    xlsx:
      entry.xlsx.kind === "candidates"
        ? {
            ...entry.xlsx,
            historyNumbers: [...entry.xlsx.historyNumbers],
            ...(context.xlsxHistoryChoice === undefined
              ? {}
              : {
                  choice: {
                    historyNumber: context.xlsxHistoryChoice.historyNumber,
                    candidateHistoryNumbers: [...context.xlsxHistoryChoice.candidateHistoryNumbers],
                  },
                }),
          }
        : entry.xlsx,
  })

  switch (outcome.kind) {
    case "history_choice_required":
      return {
        kind: "history_choice_required",
        historyNumbers: outcome.historyNumbers,
        candidateHistoryNumbers: outcome.candidateHistoryNumbers,
        productMappingKey: outcome.productMappingKey,
      }
    case "blocked": {
      const verdict = labelLevelVerdict(outcome.reason)
      if (verdict === null) return { kind: "blocked", reason: outcome.reason }
      return verdict === "history_number_not_registered" || verdict === "invalid_history_number"
        ? { kind: "skipped", reason: verdict }
        : {
            blocked: outcome.reason,
            ...(outcome.reason === "unsafe_byte_scope" && observation.safetyIssue !== null
              ? { issue: observation.safetyIssue }
              : {}),
            kind: "excluded",
            reason: verdict,
          }
    }
    case "review_required":
      return {
        item: {
          candidateHistories: outcome.candidateHistories,
          productMappingKey: outcome.productMappingKey,
          reason: outcome.reason,
          relativePath: observation.relativePath,
          token: {
            candidateHistories: outcome.candidateHistories,
            currentContentSha256: observation.contentSha256,
            productMappingKey: outcome.productMappingKey,
            reason: outcome.reason,
            relativePath: observation.relativePath,
            workspaceId: context.workspace.workspaceId,
          },
        },
        kind: "review",
      }
    case "resolved":
      return {
        decision: {
          historyNumber: outcome.effectiveHistoryNumber,
          kind: "resolved",
          source: EFFECTIVE_SOURCE[outcome.effectiveSource],
        },
        kind: "resolved",
        reconciledSource: outcome.effectiveSource,
        transition: outcome.transition,
      }
    default: {
      const unreachable: never = outcome
      return unreachable
    }
  }
}
