import { join } from "node:path"
import {
  classifyHistoryProvider,
  type RoutedHistoryGateway,
} from "../../../src/history-provider-routing.ts"
import { type LabelFile, scanLabelFolder } from "../../../src/label-inventory.ts"
import {
  createLabelSourceOverlay,
  verifyOverlaySources,
} from "../../../src/label-source-overlay.ts"
import type { LabelSourceOverlay } from "../../../src/label-source-overlay-contract.ts"
import { readStandardLabelData, type StandardLabelMatches } from "../../../src/validation-data.ts"
import type {
  ProvenanceReviewToken,
  ProvenanceValidationRequest,
  ProvenanceValidationSession,
  ReviewAcceptance,
  ReviewChoice,
} from "./provenance-validation-contract.ts"
import { applyDecisions, candidateHistories } from "./provenance-validation-decisions.ts"
import {
  observeLabel,
  overlayBlockReason,
  type ProvenanceBlockedReason,
  readLabelBytes,
  resolveRootIdentity,
  xlsxSelectionFor,
} from "./provenance-validation-observations.ts"
import type { LabelEntry } from "./provenance-validation-reconcile.ts"
import {
  enrollWorkspace,
  type ResolvedWorkspace,
  resolveWorkspace,
} from "./provenance-validation-workspace.ts"

export type * from "./provenance-validation-contract.ts"
export type { ProvenanceBlockedReason } from "./provenance-validation-observations.ts"
export type {
  ProvenanceRunOutcome,
  ProvenanceSettlement,
} from "./provenance-validation-session.ts"

/** One routed gateway per run so preflight and the validation session share lookups. */
function memoizeHistoryGateway(gateway: RoutedHistoryGateway): RoutedHistoryGateway {
  const connections = new Map<string, ReturnType<RoutedHistoryGateway["checkConnections"]>>()
  const lookups = new Map<string, ReturnType<RoutedHistoryGateway["lookupSlaughterPeriod"]>>()
  return {
    checkConnections: (providers) => {
      const key = [...providers].sort().join(",")
      const pending = connections.get(key) ?? gateway.checkConnections(providers)
      connections.set(key, pending)
      return pending
    },
    lookupSlaughterPeriod: (historyNumber) => {
      const key = String(historyNumber)
      const pending = lookups.get(key) ?? gateway.lookupSlaughterPeriod(historyNumber)
      lookups.set(key, pending)
      return pending
    },
  }
}

async function observeEntry(
  label: LabelFile,
  originalRootPath: string,
  matching: StandardLabelMatches,
): Promise<LabelEntry | null> {
  const originalBytes = await readLabelBytes(
    join(originalRootPath, ...label.relativePath.split("/")),
  )
  const selectedBytes = await readLabelBytes(label.absolutePath)
  if (originalBytes === null || selectedBytes === null) {
    return null
  }
  const xlsx = xlsxSelectionFor(matching, label.relativePath)
  const original = observeLabel({ label, originalBytes, selectedBytes: originalBytes, xlsx })
  return {
    adoption: null,
    latestPublished: null,
    label,
    observation: observeLabel({ label, originalBytes, selectedBytes, xlsx }),
    original: {
      byteLength: originalBytes.byteLength,
      contentSha256: original.contentSha256,
      historyNumber: original.historyNumber,
    },
    xlsx,
  }
}

function reviewTokenMatches(
  expected: ProvenanceReviewToken,
  actual: ProvenanceReviewToken,
): boolean {
  return (
    expected.workspaceId === actual.workspaceId &&
    expected.relativePath === actual.relativePath &&
    expected.currentContentSha256 === actual.currentContentSha256 &&
    expected.productMappingKey === actual.productMappingKey &&
    expected.reason === actual.reason &&
    expected.candidateHistories.current === actual.candidateHistories.current &&
    expected.candidateHistories.xlsx === actual.candidateHistories.xlsx
  )
}

/** Re-prepares and re-verifies every source before accepting a serialized review choice. */
export async function acceptProvenanceReview(
  request: ProvenanceValidationRequest,
  token: ProvenanceReviewToken,
  choice: ReviewChoice,
): Promise<ReviewAcceptance> {
  const prepared = await prepareProvenanceValidation(request)
  if (prepared.kind !== "history_review_required") {
    if (prepared.kind === "ready") await prepared.cleanup()
    return { kind: "rejected", reason: "source_changed" }
  }
  try {
    const item = prepared.items.find((candidate) => reviewTokenMatches(token, candidate.token))
    return item === undefined
      ? { kind: "rejected", reason: "source_changed" }
      : await prepared.accept(item.relativePath, choice)
  } finally {
    await prepared.cleanup()
  }
}

export async function prepareProvenanceValidation(
  request: ProvenanceValidationRequest,
): Promise<ProvenanceValidationSession> {
  const workspace = await resolveWorkspace(request.ledger, request.roots)
  if (!workspace.ok) {
    return { kind: "blocked", reason: workspace.reason }
  }
  const created = await createLabelSourceOverlay({
    allowCurrentInsideOutputRoot: workspace.value.current !== null,
    ...(workspace.value.current === null ? {} : { current: workspace.value.current }),
    original: workspace.value.original,
    outputRootPaths: [request.roots.outputRoot],
    resolveRootIdentity,
    stagingParentPath: request.roots.stagingParentPath,
  })
  if (!created.ok) {
    return { kind: "blocked", reason: overlayBlockReason(created.error) }
  }
  const recovery = workspace.value.previousBackupRecovery
  if (recovery !== null) {
    let currentIdentity: string
    try {
      currentIdentity = await resolveRootIdentity(recovery.candidate.rootPath)
    } catch {
      await created.overlay.cleanup()
      return { kind: "blocked", reason: "wrong_root" }
    }
    if (currentIdentity !== recovery.candidate.rootIdentity) {
      await created.overlay.cleanup()
      return { kind: "blocked", reason: "wrong_root" }
    }
    try {
      request.ledger.bindPreviousBackupRecovery({
        candidateRoot: recovery.candidate.rootPath,
        candidateRootIdentity: recovery.candidate.rootIdentity,
        expectedCurrentRoot: recovery.expectedCurrentRoot,
        expectedCurrentRootIdentity: recovery.expectedCurrentRootIdentity,
        expectedOriginalRootIdentity: recovery.expectedOriginalRootIdentity,
        workspaceId: recovery.workspaceId,
      })
    } catch {
      await created.overlay.cleanup()
      return { kind: "blocked", reason: "wrong_root" }
    }
    let boundIdentity: string
    try {
      boundIdentity = await resolveRootIdentity(recovery.candidate.rootPath)
    } catch {
      await created.overlay.cleanup()
      return { kind: "blocked", reason: "wrong_root" }
    }
    const reboundSources = await verifyOverlaySources(created.overlay)
    if (boundIdentity !== recovery.candidate.rootIdentity || !reboundSources.ok) {
      await created.overlay.cleanup()
      return { kind: "blocked", reason: "wrong_root" }
    }
  }
  try {
    return await reconcileOverlay(request, workspace.value, created.overlay)
  } catch (error) {
    await created.overlay.cleanup()
    throw error
  }
}

async function reconcileOverlay(
  request: ProvenanceValidationRequest,
  workspace: ResolvedWorkspace,
  overlay: LabelSourceOverlay,
): Promise<ProvenanceValidationSession> {
  const blocked = async (reason: ProvenanceBlockedReason): Promise<ProvenanceValidationSession> => {
    await overlay.cleanup()
    return { kind: "blocked", reason }
  }
  const staged = await scanLabelFolder(overlay.stagingRootPath)
  if (!staged.ok) {
    return await blocked("staging_failed")
  }
  const standard = await readStandardLabelData(
    request.sources.inventoryWorkbook,
    staged.labels,
    request.sources.mappingBindings ?? [],
  )
  if (!standard.ok) {
    return await blocked("inventory_unreadable")
  }
  if (standard.matching.mappingRequired.length > 0) {
    await overlay.cleanup()
    return { kind: "mapping_required", mappings: standard.matching.mappingRequired }
  }
  enrollWorkspace(request.ledger, workspace, request.roots.outputRoot)
  const gateway = memoizeHistoryGateway(request.sources.historyGateway)
  const entries: LabelEntry[] = []
  for (const label of staged.labels) {
    const observed = await observeEntry(label, workspace.original.rootPath, standard.matching)
    if (observed === null) {
      return await blocked("source_race")
    }
    entries.push({
      ...observed,
      adoption: request.ledger.getLatestAcceptedAdoption(
        workspace.workspaceId,
        observed.observation.labelKey,
      ),
      latestPublished: request.ledger.getLatestPublishedHistory(
        workspace.workspaceId,
        observed.observation.labelKey,
      ),
    })
  }
  const providers = [
    ...new Set(
      entries
        .flatMap((entry) =>
          candidateHistories(
            entry,
            request.sources.appCorrections?.get(entry.observation.relativePath) ?? null,
          ),
        )
        .map((historyNumber) => classifyHistoryProvider(historyNumber)),
    ),
  ]
  if (providers.length > 0 && !(await gateway.checkConnections(providers)).ok) {
    return await blocked("provider_unavailable")
  }
  return await applyDecisions(request, workspace, overlay, {
    entries,
    gateway,
    matching: standard.matching,
  })
}
