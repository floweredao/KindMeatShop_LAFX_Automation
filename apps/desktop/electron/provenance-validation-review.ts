import { verifyOverlaySources } from "../../../src/label-source-overlay.ts"
import type { LabelSourceOverlay } from "../../../src/label-source-overlay-contract.ts"
import type { SlaughterPeriod } from "../../../src/meatwatch-gateway.ts"
import type {
  ProvenanceReviewItem,
  ProvenanceValidationRequest,
  ProvenanceValidationSession,
  ReviewAcceptance,
  ReviewChoice,
} from "./provenance-validation-contract.ts"
import { adoptionRecord } from "./provenance-validation-decisions.ts"
import type { LabelEntry } from "./provenance-validation-reconcile.ts"
import type { ResolvedWorkspace } from "./provenance-validation-workspace.ts"

export type CapturedEvidence = {
  readonly entries: ReadonlyMap<string, LabelEntry>
  readonly periods: ReadonlyMap<string, SlaughterPeriod>
}

/** Review keeps the overlay alive so acceptance re-verifies real sources. */
export function buildReview(
  request: ProvenanceValidationRequest,
  workspace: ResolvedWorkspace,
  overlay: LabelSourceOverlay,
  items: readonly ProvenanceReviewItem[],
  captured: CapturedEvidence,
): ProvenanceValidationSession {
  return {
    accept: async (relativePath: string, choice: ReviewChoice): Promise<ReviewAcceptance> => {
      const entry = captured.entries.get(relativePath)
      const item = items.find((candidate) => candidate.relativePath === relativePath)
      if (entry === undefined || item === undefined) {
        return { kind: "rejected", reason: "unknown_choice" }
      }
      const historyNumber =
        choice === "current" ? item.candidateHistories.current : item.candidateHistories.xlsx
      const period = historyNumber === null ? undefined : captured.periods.get(historyNumber)
      if (historyNumber === null || period === undefined) {
        return { kind: "rejected", reason: "unknown_choice" }
      }
      if (!(await verifyOverlaySources(overlay)).ok) {
        return { kind: "rejected", reason: "source_changed" }
      }
      request.ledger.adoptHistory(
        adoptionRecord(
          entry,
          { historyNumber, period },
          { source: "accepted_external", workspaceId: workspace.workspaceId },
        ),
      )
      await request.ledger.createVerifiedBackup()
      return { kind: "accepted" }
    },
    cleanup: () => overlay.cleanup(),
    items,
    kind: "history_review_required",
  }
}
