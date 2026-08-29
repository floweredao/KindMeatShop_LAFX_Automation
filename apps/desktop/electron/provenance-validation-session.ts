import { scanLabelFolder } from "../../../src/label-inventory.ts"
import { verifyOverlaySources } from "../../../src/label-source-overlay.ts"
import type {
  LabelSourceOverlay,
  OverlaySource,
} from "../../../src/label-source-overlay-contract.ts"
import type { OutputPhaseObserver } from "../../../src/patched-label-output-contract.ts"
import type { SourceSnapshotVerification } from "../../../src/source-integrity.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import { labelKeyFor } from "./provenance-validation-observations.ts"
import { overlayRoot } from "./provenance-validation-workspace.ts"

export type ProvenanceRunOutcome =
  | { readonly currentPath: string; readonly kind: "published" }
  | { readonly kind: "failed" }
  | { readonly kind: "interrupted" }
  | { readonly kind: "no_output" }

export type ProvenanceSettlement =
  | { readonly kind: "committed"; readonly outputObservations: number }
  | { readonly kind: "failed" }
  | { readonly kind: "interrupted" }
  | {
      readonly kind: "recovery_required"
      readonly reason:
        | "backup_failed"
        | "ledger_commit_failed"
        | "output_missing"
        | "publication_unverified"
        | "source_changed"
    }

export type ProvenanceSourceVerification =
  | { readonly ok: true }
  | { readonly ok: false; readonly source: OverlaySource }

export type ProvenanceSessionContext = {
  readonly absorptionAdoptionIds: readonly string[]
  readonly ledger: ProvenanceLedger
  readonly overlay: LabelSourceOverlay
  readonly runId: string
  readonly workspaceId: string
}

/**
 * Journals a publication phase. A rejection here is deliberate back-pressure:
 * before the swap the output protocol blocks, after the swap it rolls back.
 */
export function createPublicationObserver(context: ProvenanceSessionContext): OutputPhaseObserver {
  return async (event) => {
    context.ledger.recordPublicationPhase({
      detail: event.currentPath,
      phase: event.phase,
      runId: context.runId,
    })
  }
}

export function createSourceVerifier(
  context: ProvenanceSessionContext,
): () => Promise<ProvenanceSourceVerification> {
  return async () => {
    const verified = await verifyOverlaySources(context.overlay)
    return verified.ok ? { ok: true } : { ok: false, source: verified.error.source }
  }
}

/** Adapts overlay verification to the publication protocol's pre-swap source gate. */
export function createExternalSourceVerifier(
  context: ProvenanceSessionContext,
): () => Promise<SourceSnapshotVerification> {
  const verify = createSourceVerifier(context)
  return async () => {
    const verified = await verify()
    return verified.ok ? { ok: true } : { ok: false, source: "labels" }
  }
}

async function recordOutputActual(
  context: ProvenanceSessionContext,
  currentPath: string,
): Promise<number | null> {
  const scan = await scanLabelFolder(currentPath)
  if (!scan.ok) {
    return null
  }
  return context.ledger.recordObservations(
    context.runId,
    scan.labels.map((label) => ({
      byteLength: label.size,
      contentSha256: label.sha256,
      historyNumber: null,
      labelKey: labelKeyFor(label.relativePath),
      productMappingKey: null,
      relativePath: label.relativePath,
      role: "output_actual",
      structuralFingerprint: null,
    })),
  )
}

async function commitPublishedRun(
  context: ProvenanceSessionContext,
  currentPath: string,
): Promise<ProvenanceSettlement> {
  const phase = context.ledger.getPublicationPhase(context.runId)
  if (phase !== "published" && phase !== "archived") {
    return { kind: "recovery_required", reason: "publication_unverified" }
  }
  const outputObservations = await recordOutputActual(context, currentPath)
  if (outputObservations === null) {
    return { kind: "recovery_required", reason: "output_missing" }
  }
  const published = await overlayRoot(currentPath)
  if (published === null) return { kind: "recovery_required", reason: "output_missing" }
  try {
    context.ledger.commitPublishedRun({
      absorptionAdoptionIds: context.absorptionAdoptionIds,
      currentRoot: published.rootPath,
      currentRootIdentity: published.rootIdentity,
      outputRootIdentity: published.rootIdentity,
      runId: context.runId,
      workspaceId: context.workspaceId,
    })
  } catch (error) {
    if (!(error instanceof Error)) throw error
    context.ledger.interruptRun(context.runId)
    return { kind: "recovery_required", reason: "ledger_commit_failed" }
  }
  try {
    await context.ledger.createVerifiedBackup()
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return { kind: "recovery_required", reason: "backup_failed" }
  }
  return { kind: "committed", outputObservations }
}

async function commitNoOutputRun(context: ProvenanceSessionContext): Promise<ProvenanceSettlement> {
  const verified = await verifyOverlaySources(context.overlay)
  if (!verified.ok) {
    context.ledger.interruptRun(context.runId)
    return { kind: "recovery_required", reason: "source_changed" }
  }
  try {
    context.ledger.commitRunWithAbsorptions(context.runId, context.absorptionAdoptionIds)
  } catch (error) {
    if (!(error instanceof Error)) throw error
    context.ledger.interruptRun(context.runId)
    return { kind: "recovery_required", reason: "ledger_commit_failed" }
  }
  try {
    await context.ledger.createVerifiedBackup()
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return { kind: "recovery_required", reason: "backup_failed" }
  }
  return { kind: "committed", outputObservations: 0 }
}

export function createSettlement(
  context: ProvenanceSessionContext,
): (outcome: ProvenanceRunOutcome) => Promise<ProvenanceSettlement> {
  return async (outcome) => {
    switch (outcome.kind) {
      case "interrupted":
        context.ledger.interruptRun(context.runId)
        return { kind: "interrupted" }
      case "failed":
        context.ledger.failRun(context.runId)
        return { kind: "failed" }
      case "no_output":
        return await commitNoOutputRun(context)
      case "published":
        return await commitPublishedRun(context, outcome.currentPath)
      default: {
        const unreachable: never = outcome
        return unreachable
      }
    }
  }
}
