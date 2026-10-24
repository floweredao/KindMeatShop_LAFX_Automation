import type {
  HistoryProviderFailure,
  RoutedHistoryGateway,
} from "../../../src/history-provider-routing.ts"
import type { LabelPeriodRule } from "../../../src/label-period-rule.ts"
import type { OutputPhaseObserver } from "../../../src/patched-label-output-contract.ts"
import type { MappingRequired, ProductMappingBinding } from "../../../src/product-mapping.ts"
import type { SourceSnapshotVerification } from "../../../src/source-integrity.ts"
import type {
  EffectiveHistoryDecision,
  HistoryCandidateChoice,
  HistoryChoiceRequired,
  ValidationFileFailure,
  ValidationSelection,
} from "../../../src/validation-plan.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import type {
  ProvenanceBlockedReason,
  ProvenanceSafetyIssue,
} from "./provenance-validation-observations.ts"
import type {
  ProvenanceRunOutcome,
  ProvenanceSettlement,
  ProvenanceSourceVerification,
} from "./provenance-validation-session.ts"

export type ProvenanceRoots = {
  readonly workspaceId?: string
  /** Managed mode: the current root is the live folder whose membership staff controls. */
  readonly currentMembership?: "authoritative"
  readonly currentRoot: string | null
  readonly originalRoot: string
  readonly outputRoot: string
  readonly stagingParentPath: string
}

export type ProvenanceSources = {
  readonly appCorrections?: ReadonlyMap<string, string>
  readonly historyGateway: RoutedHistoryGateway
  readonly inventoryWorkbook: string
  readonly mappingBindings?: readonly ProductMappingBinding[]
  readonly xlsxHistoryChoices?: ReadonlyMap<string, HistoryCandidateChoice>
}

export type ProvenanceValidationRequest = {
  readonly ledger: ProvenanceLedger
  readonly reportLabelCheck?: (completed: number, total: number) => void
  readonly roots: ProvenanceRoots
  readonly runId: string
  readonly selection?: ValidationSelection
  readonly sources: ProvenanceSources
}

/** Which candidate the operator accepted for a reviewed label. */
export type ReviewChoice = "current" | "xlsx"

export type ProvenanceReviewToken = {
  readonly candidateHistories: {
    readonly current: string | null
    readonly xlsx: string | null
  }
  readonly currentContentSha256: string
  readonly productMappingKey: string
  readonly reason: "adoption_scope_changed" | "novel_external_conflict" | "xlsx_mapping_changed"
  readonly relativePath: string
  readonly workspaceId: string
}

export type ProvenanceReviewItem = {
  readonly candidateHistories: ProvenanceReviewToken["candidateHistories"]
  readonly productMappingKey: string
  readonly reason: ProvenanceReviewToken["reason"]
  readonly relativePath: string
  readonly token: ProvenanceReviewToken
}

export type ReviewAcceptance =
  | { readonly kind: "accepted" }
  | { readonly kind: "rejected"; readonly reason: "source_changed" | "unknown_choice" }

export type ProvenanceReviewSession = {
  readonly accept: (relativePath: string, choice: ReviewChoice) => Promise<ReviewAcceptance>
  readonly cleanup: () => Promise<void>
  readonly items: readonly ProvenanceReviewItem[]
  readonly kind: "history_review_required"
}

export type ProvenanceReadySession = {
  readonly cleanup: () => Promise<void>
  readonly effectiveHistories: ReadonlyMap<string, EffectiveHistoryDecision>
  readonly historyGateway: RoutedHistoryGateway
  readonly kind: "ready"
  readonly labelFolder: string
  readonly observeOutputPhase: OutputPhaseObserver
  readonly settle: (outcome: ProvenanceRunOutcome) => Promise<ProvenanceSettlement>
  /** Labels left untouched for a per-label reason; the staged run must not read them. */
  readonly skippedLabels: readonly ValidationFileFailure[]
  /** Expiry period rules printed in each label's immutable template. */
  readonly templatePeriodRules: ReadonlyMap<string, LabelPeriodRule>
  readonly verifyExternalSources: () => Promise<SourceSnapshotVerification>
  readonly verifySources: () => Promise<ProvenanceSourceVerification>
  readonly workspaceId: string
}

export type ProvenanceValidationSession =
  | {
      readonly failures?: readonly HistoryProviderFailure[]
      readonly issue?: ProvenanceSafetyIssue
      readonly kind: "blocked"
      readonly reason: ProvenanceBlockedReason
    }
  | { readonly kind: "mapping_required"; readonly mappings: readonly MappingRequired[] }
  | { readonly kind: "history_choice_required"; readonly items: readonly HistoryChoiceRequired[] }
  | ProvenanceReadySession
  | ProvenanceReviewSession
