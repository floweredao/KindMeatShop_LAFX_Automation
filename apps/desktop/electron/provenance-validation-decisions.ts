import { randomUUID } from "node:crypto"
import {
  classifyHistoryProvider,
  type RoutedHistoryGateway,
} from "../../../src/history-provider-routing.ts"
import type { LabelSourceOverlay } from "../../../src/label-source-overlay-contract.ts"
import { historyMatchesLabelSpecies } from "../../../src/label-species.ts"
import type { SlaughterPeriod } from "../../../src/meatwatch-gateway.ts"
import type { StandardLabelMatches } from "../../../src/validation-data.ts"
import type {
  EffectiveHistoryDecision,
  HistoryChoiceRequired,
} from "../../../src/validation-plan.ts"
import type { LedgerAdoptionInput } from "./provenance-ledger-contracts.ts"
import { recordBaselineObservations } from "./provenance-validation-baseline.ts"
import type {
  ProvenanceReviewItem,
  ProvenanceValidationRequest,
  ProvenanceValidationSession,
} from "./provenance-validation-contract.ts"
import { candidateHistories, verifyHistories } from "./provenance-validation-history.ts"
import { decideLabel, type LabelEntry } from "./provenance-validation-reconcile.ts"
import { buildReview } from "./provenance-validation-review.ts"
import {
  createExternalSourceVerifier,
  createPublicationObserver,
  createSettlement,
  createSourceVerifier,
  type ProvenanceSessionContext,
} from "./provenance-validation-session.ts"
import type { ResolvedWorkspace } from "./provenance-validation-workspace.ts"

export type DecisionScope = {
  readonly entries: readonly LabelEntry[]
  readonly gateway: RoutedHistoryGateway
  readonly matching: StandardLabelMatches
  readonly selectedPaths: ReadonlySet<string>
}

export function adoptionRecord(
  entry: LabelEntry,
  decision: { readonly historyNumber: string; readonly period: SlaughterPeriod },
  origin: { readonly source: "accepted_external" | "app_recorded"; readonly workspaceId: string },
) {
  return {
    acceptedRunId: null,
    adoptedHistoryNumber: decision.historyNumber,
    fieldSha256: entry.observation.contentSha256,
    id: randomUUID(),
    labelKey: entry.observation.labelKey,
    policyVersion: 2,
    productMappingKey: entry.observation.productMappingKey,
    provider: classifyHistoryProvider(decision.historyNumber),
    providerVerifiedAt: new Date().toISOString(),
    relativePath: entry.observation.relativePath,
    resolvedXlsxHistoryNumber: entry.xlsx.kind === "selected" ? entry.xlsx.historyNumber : null,
    slaughterDate: decision.period.startDate.toString(),
    slaughterEndDate: decision.period.endDate?.toString() ?? null,
    source: origin.source,
    structuralFingerprint: entry.observation.structuralFingerprint ?? "",
    workspaceId: origin.workspaceId,
  }
}

export async function applyDecisions(
  request: ProvenanceValidationRequest,
  workspace: ResolvedWorkspace,
  overlay: LabelSourceOverlay,
  scope: DecisionScope,
): Promise<ProvenanceValidationSession> {
  const periods = new Map<string, SlaughterPeriod>()
  const ambiguous = new Set(scope.matching.mappingRequired.map((mapping) => mapping.relativePath))
  const baseline = request.ledger.getActiveBaseline(workspace.workspaceId)
  if (baseline !== null) {
    const immutableOriginals = new Map(
      baseline.observations
        .filter((item) => item.role === "original")
        .map((item) => [item.labelKey, item]),
    )
    if (
      immutableOriginals.size !== scope.entries.length ||
      scope.entries.some((entry) => !immutableOriginals.has(entry.observation.labelKey))
    ) {
      await overlay.cleanup()
      return { kind: "blocked", reason: "membership_mismatch" }
    }
    if (
      scope.entries.some((entry) => {
        const original = immutableOriginals.get(entry.observation.labelKey)
        return (
          original === undefined ||
          original.byteLength !== entry.original.byteLength ||
          original.contentSha256 !== entry.original.contentSha256
        )
      })
    ) {
      await overlay.cleanup()
      return { kind: "blocked", reason: "source_race" }
    }
  }
  const unsafe = scope.entries.find((entry) => entry.observation.byteAudit === "unsafe")
  if (unsafe !== undefined) {
    await overlay.cleanup()
    return {
      ...(unsafe.observation.safetyIssue === null ? {} : { issue: unsafe.observation.safetyIssue }),
      kind: "blocked",
      reason: "unsafe_byte_scope",
    }
  }
  const selectedEntries = scope.entries.filter((entry) =>
    scope.selectedPaths.has(entry.label.relativePath),
  )
  if (
    selectedEntries.some((entry) =>
      candidateHistories(
        entry,
        request.sources.appCorrections?.get(entry.label.relativePath) ?? null,
      ).some((history) => !historyMatchesLabelSpecies(entry.label, history)),
    )
  ) {
    await overlay.cleanup()
    return { kind: "blocked", reason: "label_species_conflict" }
  }
  const providers = [
    ...new Set(
      selectedEntries
        .flatMap((entry) =>
          candidateHistories(
            entry,
            request.sources.appCorrections?.get(entry.label.relativePath) ?? null,
          ),
        )
        .map((history) => classifyHistoryProvider(history)),
    ),
  ]
  if (providers.length > 0) {
    const connection = await scope.gateway.checkConnections(providers)
    if (!connection.ok) {
      await overlay.cleanup()
      return { failures: connection.failures, kind: "blocked", reason: "provider_unavailable" }
    }
  }
  const effectiveHistories = new Map<string, EffectiveHistoryDecision>()
  const reviewItems: ProvenanceReviewItem[] = []
  const historyChoicesRequired: HistoryChoiceRequired[] = []
  const entryMap = new Map<string, LabelEntry>()
  const absorptionAdoptionIds: string[] = []
  const pendingAdoptions: LedgerAdoptionInput[] = []

  for (const entry of selectedEntries) {
    const relativePath = entry.observation.relativePath
    entryMap.set(relativePath, entry)
    const correction = request.sources.appCorrections?.get(relativePath) ?? null
    const providerVerification = await verifyHistories(
      scope.gateway,
      candidateHistories(entry, correction),
      periods,
    )
    const requestedHistoryChoice = request.sources.xlsxHistoryChoices?.get(relativePath)
    const decided = decideLabel({
      ambiguous: ambiguous.has(relativePath),
      baseline:
        baseline?.observations.find(
          (item) => item.labelKey === entry.observation.labelKey && item.role === "field_current",
        ) ?? null,
      correction,
      entry,
      periods,
      providerVerification: providerVerification.kind,
      ...(requestedHistoryChoice?.productMappingKey === entry.observation.productMappingKey
        ? { xlsxHistoryChoice: requestedHistoryChoice }
        : {}),
      workspace: {
        rootIdentity: workspace.original.rootIdentity,
        workspaceId: workspace.workspaceId,
      },
    })
    if (decided.kind === "history_choice_required") {
      historyChoicesRequired.push({
        relativePath,
        productMappingKey: entry.observation.productMappingKey,
        candidateHistoryNumbers:
          entry.xlsx.kind === "candidates" ? [...entry.xlsx.historyNumbers].sort() : [],
        options: decided.historyNumbers.flatMap((historyNumber) => {
          const period = periods.get(historyNumber)
          return period === undefined
            ? []
            : [
                {
                  historyNumber,
                  slaughterStartDate: period.startDate.toString(),
                  slaughterEndDate: period.endDate?.toString() ?? null,
                },
              ]
        }),
      })
      continue
    }
    if (decided.kind === "blocked") {
      await overlay.cleanup()
      return {
        ...(decided.issue === undefined ? {} : { issue: decided.issue }),
        ...(decided.reason === "provider_unavailable" && providerVerification.kind === "unavailable"
          ? { failures: [providerVerification.failure] }
          : {}),
        kind: "blocked",
        reason: decided.reason,
      }
    }
    if (decided.kind === "skipped") {
      effectiveHistories.set(relativePath, { kind: "blocked", reason: decided.reason })
      continue
    }
    if (decided.kind === "review") {
      reviewItems.push(decided.item)
      continue
    }
    effectiveHistories.set(relativePath, decided.decision)
    const period = periods.get(decided.decision.historyNumber)
    const alreadyAdopted =
      entry.adoption !== null &&
      entry.adoption.status === "active" &&
      entry.adoption.adoptedHistoryNumber === decided.decision.historyNumber
    if (period !== undefined && !alreadyAdopted) {
      const record = adoptionRecord(
        entry,
        { historyNumber: decided.decision.historyNumber, period },
        {
          source:
            decided.reconciledSource === "app_recorded" ? "app_recorded" : "accepted_external",
          workspaceId: workspace.workspaceId,
        },
      )
      pendingAdoptions.push({ ...record, acceptedRunId: request.runId })
    }
  }

  if (historyChoicesRequired.length > 0) {
    await overlay.cleanup()
    return { kind: "history_choice_required", items: historyChoicesRequired }
  }
  if (reviewItems.length > 0) {
    return buildReview(request, workspace, overlay, reviewItems, {
      entries: entryMap,
      periods,
    })
  }

  request.ledger.beginRun({
    id: request.runId,
    parentRunId: baseline?.run.id ?? null,
    workspaceId: workspace.workspaceId,
  })
  recordBaselineObservations(request, scope, baseline)
  const context: ProvenanceSessionContext = {
    absorptionAdoptionIds,
    ledger: request.ledger,
    overlay,
    pendingAdoptions,
    runId: request.runId,
    workspaceId: workspace.workspaceId,
  }
  return {
    cleanup: () => overlay.cleanup(),
    effectiveHistories,
    historyGateway: scope.gateway,
    kind: "ready",
    labelFolder: overlay.stagingRootPath,
    observeOutputPhase: createPublicationObserver(context),
    settle: createSettlement(context),
    verifyExternalSources: createExternalSourceVerifier(context),
    verifySources: createSourceVerifier(context),
    workspaceId: workspace.workspaceId,
  }
}
