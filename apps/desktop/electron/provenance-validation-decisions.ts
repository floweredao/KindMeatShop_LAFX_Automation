import { randomUUID } from "node:crypto"
import {
  classifyHistoryProvider,
  type RoutedHistoryGateway,
} from "../../../src/history-provider-routing.ts"
import { parseHistoryNumber } from "../../../src/inventory-table.ts"
import type { LabelSourceOverlay } from "../../../src/label-source-overlay-contract.ts"
import type { SlaughterPeriod } from "../../../src/meatwatch-gateway.ts"
import type { StandardLabelMatches } from "../../../src/validation-data.ts"
import type { EffectiveHistoryDecision } from "../../../src/validation-plan.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import type {
  ProvenanceReviewItem,
  ProvenanceValidationRequest,
  ProvenanceValidationSession,
} from "./provenance-validation-contract.ts"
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
  readonly matching: StandardLabelMatches
}

export function candidateHistories(
  entry: LabelEntry,
  correction: string | null,
): readonly string[] {
  return [
    ...new Set(
      [
        entry.observation.historyNumber,
        entry.xlsx.kind === "selected" ? entry.xlsx.historyNumber : null,
        entry.adoption?.adoptedHistoryNumber ?? null,
        correction,
      ].filter((value): value is string => value !== null),
    ),
  ]
}

export async function verifyHistories(
  gateway: RoutedHistoryGateway,
  candidates: readonly string[],
  periods: Map<string, SlaughterPeriod>,
): Promise<"invalid" | "unavailable" | "verified"> {
  let verification: "invalid" | "unavailable" | "verified" = "verified"
  for (const candidate of candidates) {
    const historyNumber = parseHistoryNumber(candidate)
    if (historyNumber === null) {
      return "invalid"
    }
    const lookup = await gateway.lookupSlaughterPeriod(historyNumber)
    if (lookup.ok) {
      periods.set(candidate, lookup.slaughterPeriod)
      continue
    }
    if (lookup.error.kind !== "unknown_record") {
      return "unavailable"
    }
    verification = "invalid"
  }
  return verification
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
    policyVersion: 1,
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

/** Baseline evidence keeps both the immutable original and the observed current. */
function recordBaselineObservations(
  ledger: ProvenanceLedger,
  runId: string,
  entries: readonly LabelEntry[],
): void {
  ledger.recordObservations(
    runId,
    entries.flatMap((entry) => {
      const shared = {
        labelKey: labelKeyFor(entry.observation.relativePath),
        productMappingKey: entry.observation.productMappingKey,
        relativePath: entry.observation.relativePath,
        structuralFingerprint: entry.observation.structuralFingerprint,
      }
      return [
        {
          ...shared,
          byteLength: entry.original.byteLength,
          contentSha256: entry.original.contentSha256,
          historyNumber: entry.original.historyNumber,
          role: "original",
        },
        {
          ...shared,
          byteLength: entry.observation.byteLength,
          contentSha256: entry.observation.contentSha256,
          historyNumber: entry.observation.historyNumber,
          role: "field_current",
        },
      ]
    }),
  )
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
  const effectiveHistories = new Map<string, EffectiveHistoryDecision>()
  const reviewItems: ProvenanceReviewItem[] = []
  const entryMap = new Map<string, LabelEntry>()
  const absorptionAdoptionIds: string[] = []
  let adoptionWritten = false

  for (const entry of scope.entries) {
    const relativePath = entry.observation.relativePath
    entryMap.set(relativePath, entry)
    const correction = request.sources.appCorrections?.get(relativePath) ?? null
    const providerVerification = await verifyHistories(
      scope.gateway,
      candidateHistories(entry, correction),
      periods,
    )
    const decided = decideLabel({
      ambiguous: ambiguous.has(relativePath),
      baseline:
        baseline?.observations.find(
          (item) => item.labelKey === entry.observation.labelKey && item.role === "field_current",
        ) ?? null,
      correction,
      entry,
      providerVerification,
      workspace: {
        rootIdentity: workspace.original.rootIdentity,
        workspaceId: workspace.workspaceId,
      },
    })
    if (decided.kind === "blocked") {
      await overlay.cleanup()
      return {
        ...(decided.issue === undefined ? {} : { issue: decided.issue }),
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
      entry.adoption.adoptedHistoryNumber === decided.decision.historyNumber
    if (
      period !== undefined &&
      !alreadyAdopted &&
      (decided.transition === "create" || decided.transition === "supersede")
    ) {
      const record = adoptionRecord(
        entry,
        { historyNumber: decided.decision.historyNumber, period },
        {
          source:
            decided.reconciledSource === "app_recorded" ? "app_recorded" : "accepted_external",
          workspaceId: workspace.workspaceId,
        },
      )
      request.ledger.adoptHistory(record)
      adoptionWritten = true
    }
    if (decided.transition === "absorb" && entry.adoption !== null) {
      absorptionAdoptionIds.push(entry.adoption.id)
    }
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
  recordBaselineObservations(request.ledger, request.runId, scope.entries)
  if (adoptionWritten) {
    try {
      await request.ledger.createVerifiedBackup()
    } catch (error) {
      request.ledger.interruptRun(request.runId)
      throw error
    }
  }
  const context: ProvenanceSessionContext = {
    absorptionAdoptionIds,
    ledger: request.ledger,
    overlay,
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
