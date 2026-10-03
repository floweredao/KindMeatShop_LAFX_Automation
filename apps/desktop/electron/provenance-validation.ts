import { join } from "node:path"
import { type LabelFile, scanLabelFolder } from "../../../src/label-inventory.ts"
import { matchLabelsToInventory } from "../../../src/label-matching.ts"
import { inferLabelPeriodEnd, type LabelPeriodRule } from "../../../src/label-period-rule.ts"
import {
  createLabelSourceOverlay,
  verifyOverlaySources,
} from "../../../src/label-source-overlay.ts"
import type { LabelSourceOverlay } from "../../../src/label-source-overlay-contract.ts"
import { readStandardLabelData, type StandardLabelMatches } from "../../../src/validation-data.ts"
import { selectValidationLabels, type ValidationFileFailure } from "../../../src/validation-plan.ts"
import type {
  ProvenanceReviewToken,
  ProvenanceValidationRequest,
  ProvenanceValidationSession,
  ReviewAcceptance,
  ReviewChoice,
} from "./provenance-validation-contract.ts"
import { applyDecisions } from "./provenance-validation-decisions.ts"
import { memoizeHistoryGateway } from "./provenance-validation-history.ts"
import {
  observeLabel,
  overlayBlockReason,
  type ProvenanceBlockedReason,
  readLabelBytes,
  xlsxSelectionFor,
} from "./provenance-validation-observations.ts"
import type { LabelEntry } from "./provenance-validation-reconcile.ts"
import {
  enrollWorkspace,
  type ResolvedWorkspace,
  resolveProvenanceRootIdentity as resolveRootIdentity,
  resolveWorkspace,
} from "./provenance-validation-workspace.ts"

export type * from "./provenance-validation-contract.ts"
export type { ProvenanceBlockedReason } from "./provenance-validation-observations.ts"
export type {
  ProvenanceRunOutcome,
  ProvenanceSettlement,
} from "./provenance-validation-session.ts"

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
  const prepared = await prepareProvenanceValidation({
    ...request,
    selection: {
      kind: "individual",
      labelPath: join(request.roots.originalRoot, ...token.relativePath.split("/")),
    },
  })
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
    ...(request.roots.currentMembership === undefined
      ? {}
      : { currentMembership: request.roots.currentMembership }),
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
  const selected = selectValidationLabels(
    staged.labels.map((label) => ({
      ...label,
      absolutePath: join(request.roots.originalRoot, ...label.relativePath.split("/")),
    })),
    request.selection ?? { kind: "bulk", excludedRelativePaths: [] },
  )
  if (!selected.ok) return await blocked(selected.reason)
  const selectedPaths = new Set(selected.labels.map((label) => label.relativePath))
  const unregisteredPaths = new Set(
    overlay.manifest.files
      .filter((file) => file.originalSha256 === null)
      .map((file) => file.relativePath),
  )
  const skipped: ValidationFileFailure[] =
    request.selection?.kind === "individual"
      ? []
      : overlay.manifest.omittedOriginalPaths.map((relativePath) => ({
          reason: "label_deleted" as const,
          relativePath,
        }))
  let historyOwners: ReadonlyMap<string, ReadonlySet<string>> = new Map()
  let matching: StandardLabelMatches = {
    ok: true,
    matches: [],
    fallbackLabels: [],
    mappingRequired: [],
    skippedLabels: [],
    unmatchedLabels: [],
  }
  // Source safety precedes product routing: a changed protected product name
  // must not turn tampering into an innocuous unmatched-product dialog.
  // A label edited outside its fields, or one without a registered original, is excluded here
  // and never reaches product routing or patching.
  for (const label of staged.labels) {
    if (unregisteredPaths.has(label.relativePath)) {
      if (selectedPaths.delete(label.relativePath))
        skipped.push({ reason: "label_not_registered", relativePath: label.relativePath })
      continue
    }
    const entry = await observeEntry(label, workspace.original.rootPath, matching)
    if (entry === null) return await blocked("source_race")
    if (entry.observation.byteAudit !== "unsafe") continue
    if (request.roots.currentMembership !== "authoritative") {
      await overlay.cleanup()
      return {
        kind: "blocked",
        reason: "unsafe_byte_scope",
        ...(entry.observation.safetyIssue === null ? {} : { issue: entry.observation.safetyIssue }),
      }
    }
    if (selectedPaths.delete(label.relativePath))
      skipped.push({ reason: "label_content_changed", relativePath: label.relativePath })
  }
  const trackedLabels = staged.labels.filter((label) => !unregisteredPaths.has(label.relativePath))
  if (selectedPaths.size > 0 && request.sources.inventoryWorkbook.trim() === "") {
    const fallback = matchLabelsToInventory(
      staged.labels.filter((label) => selectedPaths.has(label.relativePath)),
      [],
      request.sources.mappingBindings ?? [],
      workspace.workspaceId,
    )
    if (!fallback.ok) return await blocked("label_species_conflict")
    matching = fallback
  } else if (selectedPaths.size > 0) {
    const standard = await readStandardLabelData(
      request.sources.inventoryWorkbook,
      staged.labels.filter((label) => selectedPaths.has(label.relativePath)),
      request.sources.mappingBindings ?? [],
      workspace.workspaceId,
    )
    if (!standard.ok) {
      return await blocked(
        standard.error.kind === "label_matching_failed" &&
          standard.error.cause.kind === "label_species_conflict"
          ? "label_species_conflict"
          : "inventory_unreadable",
      )
    }
    matching = standard.matching
    historyOwners = standard.historyOwners
  }
  if (matching.mappingRequired.length > 0) {
    await overlay.cleanup()
    return { kind: "mapping_required", mappings: matching.mappingRequired }
  }
  enrollWorkspace(request.ledger, workspace, request.roots.outputRoot)
  const gateway = memoizeHistoryGateway(request.sources.historyGateway)
  const entries: LabelEntry[] = []
  for (const label of trackedLabels) {
    const observed = await observeEntry(label, workspace.original.rootPath, matching)
    if (observed === null) {
      return await blocked("source_race")
    }
    entries.push({
      ...observed,
      adoption: selectedPaths.has(label.relativePath)
        ? request.ledger.getLatestAcceptedAdoption(
            workspace.workspaceId,
            observed.observation.labelKey,
          )
        : null,
      latestPublished: selectedPaths.has(label.relativePath)
        ? request.ledger.getLatestPublishedHistory(
            workspace.workspaceId,
            observed.observation.labelKey,
          )
        : null,
    })
  }
  const templatePeriodRules = new Map<string, LabelPeriodRule>()
  for (const label of trackedLabels) {
    const template = await readLabelBytes(
      join(workspace.original.rootPath, ...label.relativePath.split("/")),
    )
    const rule = template === null ? null : inferLabelPeriodEnd(template)
    if (rule !== null) templatePeriodRules.set(label.relativePath, rule)
  }
  return await applyDecisions(request, workspace, overlay, {
    templatePeriodRules,
    entries,
    gateway,
    historyOwners,
    matching,
    selectedPaths,
    skipped,
  })
}
