import { randomUUID } from "node:crypto"
import {
  classifyHistoryProvider,
  type RoutedHistoryGateway,
} from "../../../src/history-provider-routing.ts"
import type { LabelPeriodRule } from "../../../src/label-period-rule.ts"
import type { LabelSourceOverlay } from "../../../src/label-source-overlay-contract.ts"
import { historyMatchesLabelSpecies } from "../../../src/label-species.ts"
import type { SlaughterPeriod } from "../../../src/meatwatch-gateway.ts"
import type { StandardLabelMatches } from "../../../src/validation-data.ts"
import type {
  EffectiveHistoryDecision,
  HistoryChoiceRequired,
  ValidationFileFailure,
} from "../../../src/validation-plan.ts"
import type { LedgerAdoptionInput } from "./provenance-ledger-contracts.ts"
import { recordBaselineObservations } from "./provenance-validation-baseline.ts"
import type {
  ProvenanceReviewItem,
  ProvenanceValidationRequest,
  ProvenanceValidationSession,
} from "./provenance-validation-contract.ts"
import { candidateHistories, verifyHistories } from "./provenance-validation-history.ts"
import { labelKeyFor } from "./provenance-validation-observations.ts"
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
  /** XLSX product identities per history number; empty when no workbook is configured. */
  readonly historyOwners: ReadonlyMap<string, ReadonlySet<string>>
  readonly matching: StandardLabelMatches
  readonly selectedPaths: ReadonlySet<string>
  /** Labels already excluded before product routing (new, edited outside fields, deleted). */
  readonly skipped: readonly ValidationFileFailure[]
  readonly templatePeriodRules: ReadonlyMap<string, LabelPeriodRule>
}

/** A hand-typed number another XLSX product lists, and this product does not, is not adopted. */
function belongsToAnotherProduct(
  owners: ReadonlyMap<string, ReadonlySet<string>>,
  historyNumber: string,
  productMappingKey: string,
): boolean {
  const listed = owners.get(historyNumber)
  return listed !== undefined && listed.size > 0 && !listed.has(productMappingKey)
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
  const omittedKeys = overlay.manifest.omittedOriginalPaths.map((path) => labelKeyFor(path))
  if (baseline === null && omittedKeys.length > 0) {
    await overlay.cleanup()
    return { kind: "blocked", reason: "membership_mismatch" }
  }
  if (baseline !== null) {
    const immutableOriginals = new Map(
      baseline.observations
        .filter((item) => item.role === "original")
        .map((item) => [item.labelKey, item]),
    )
    if (
      immutableOriginals.size !== scope.entries.length + omittedKeys.length ||
      scope.entries.some((entry) => !immutableOriginals.has(entry.observation.labelKey)) ||
      omittedKeys.some((key) => !immutableOriginals.has(key))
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
  // Only the managed live folder skips per label; legacy separate output stays fail-closed.
  const perLabel = request.roots.currentMembership === "authoritative"
  const skippedLabels: ValidationFileFailure[] = [...scope.skipped]
  const eligibleEntries = scope.entries.filter(
    (entry) =>
      scope.selectedPaths.has(entry.label.relativePath) && entry.observation.byteAudit !== "unsafe",
  )
  const speciesConflicts = eligibleEntries.filter((entry) =>
    candidateHistories(
      entry,
      request.sources.appCorrections?.get(entry.label.relativePath) ?? null,
    ).some((history) => !historyMatchesLabelSpecies(entry.label, history)),
  )
  if (
    speciesConflicts.some(
      (entry) => !perLabel || request.sources.appCorrections?.has(entry.label.relativePath),
    )
  ) {
    await overlay.cleanup()
    return { kind: "blocked", reason: "label_species_conflict" }
  }
  for (const entry of speciesConflicts)
    skippedLabels.push({ reason: "label_species_conflict", relativePath: entry.label.relativePath })
  const selectedEntries = eligibleEntries.filter((entry) => !speciesConflicts.includes(entry))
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
  // A provider that cannot connect only skips the labels that need it, while another provider
  // still works; those labels stay unchanged because none of their numbers can be verified.
  const blockedProviders = new Set<string>()
  if (providers.length > 0) {
    const connection = await scope.gateway.checkConnections(providers)
    if (!connection.ok) {
      const failedProviders = new Set(connection.failures.map((failure) => failure.provider))
      if (!perLabel || providers.every((provider) => failedProviders.has(provider))) {
        await overlay.cleanup()
        return { failures: connection.failures, kind: "blocked", reason: "provider_unavailable" }
      }
      for (const provider of failedProviders) blockedProviders.add(provider)
    }
  }
  const effectiveHistories = new Map<string, EffectiveHistoryDecision>()
  const reviewItems: ProvenanceReviewItem[] = []
  const historyChoicesRequired: HistoryChoiceRequired[] = []
  const entryMap = new Map<string, LabelEntry>()
  const absorptionAdoptionIds: string[] = []
  const pendingAdoptions: LedgerAdoptionInput[] = []

  for (const [checkedCount, entry] of selectedEntries.entries()) {
    request.reportLabelCheck?.(checkedCount, selectedEntries.length)
    const relativePath = entry.observation.relativePath
    entryMap.set(relativePath, entry)
    const correction = request.sources.appCorrections?.get(relativePath) ?? null
    const blockedHistory = candidateHistories(entry, correction).find((history) =>
      blockedProviders.has(classifyHistoryProvider(history)),
    )
    if (blockedHistory !== undefined) {
      skippedLabels.push({
        historyNumber: blockedHistory,
        provider: classifyHistoryProvider(blockedHistory),
        reason: "history_lookup_failed",
        relativePath,
      })
      continue
    }
    const providerVerification = await verifyHistories(
      scope.gateway,
      candidateHistories(entry, correction),
      periods,
    )
    if (providerVerification.kind === "unavailable") {
      if (!perLabel || providerVerification.scope === "provider") {
        await overlay.cleanup()
        return {
          failures: [providerVerification.failure],
          kind: "blocked",
          reason: "provider_unavailable",
        }
      }
      const { historyNumber, provider } = providerVerification.failure
      skippedLabels.push({
        ...(historyNumber === undefined ? {} : { historyNumber }),
        provider,
        reason: "history_lookup_failed",
        relativePath,
      })
      continue
    }
    const baselineField =
      baseline?.observations.find(
        (item) => item.labelKey === entry.observation.labelKey && item.role === "field_current",
      ) ?? null
    const requestedHistoryChoice = request.sources.xlsxHistoryChoices?.get(relativePath)
    const decided = decideLabel({
      ambiguous: ambiguous.has(relativePath),
      baseline: baselineField,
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
        kind: "blocked",
        reason: decided.reason,
      }
    }
    if (decided.kind === "excluded") {
      if (!perLabel) {
        await overlay.cleanup()
        return {
          ...(decided.issue === undefined ? {} : { issue: decided.issue }),
          kind: "blocked",
          reason: decided.blocked,
        }
      }
      skippedLabels.push({ reason: decided.reason, relativePath })
      continue
    }
    if (decided.kind === "skipped") {
      effectiveHistories.set(relativePath, { kind: "blocked", reason: decided.reason })
      continue
    }
    if (decided.kind === "review") {
      reviewItems.push(decided.item)
      continue
    }
    if (
      decided.reconciledSource === "external_edit" &&
      belongsToAnotherProduct(
        scope.historyOwners,
        decided.decision.historyNumber,
        entry.observation.productMappingKey,
      )
    ) {
      skippedLabels.push({
        historyNumber: decided.decision.historyNumber,
        reason: "history_number_other_product",
        relativePath,
      })
      continue
    }
    const printedNumber = entry.observation.historyNumber
    const handTyped =
      printedNumber !== null &&
      entry.observation.byteAudit === "editable_fields_only" &&
      printedNumber !== (baselineField?.historyNumber ?? entry.original.historyNumber)
    effectiveHistories.set(
      relativePath,
      handTyped && printedNumber !== decided.decision.historyNumber
        ? { ...decided.decision, replacedManualHistoryNumber: printedNumber }
        : decided.decision,
    )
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

  request.reportLabelCheck?.(selectedEntries.length, selectedEntries.length)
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
  recordBaselineObservations(request, scope, baseline, omittedKeys)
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
    skippedLabels,
    templatePeriodRules: scope.templatePeriodRules,
    verifyExternalSources: createExternalSourceVerifier(context),
    verifySources: createSourceVerifier(context),
    workspaceId: workspace.workspaceId,
  }
}
