import { readdir } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { z } from "zod"
import { readDailyManifest, verifyDailyReady } from "../../../src/patched-label-daily.ts"
import { canonicalizePotentialPath } from "../../../src/patched-label-path-safety.ts"
import { finalizePublication } from "../../../src/patched-label-publication.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import { overlayRoot } from "./provenance-validation-workspace.ts"

const RecoveryDetail = z.strictObject({
  currentPath: z.string().min(1),
  workingPath: z.string().min(1),
  archivedPath: z.string().min(1).nullable(),
})

/**
 * Explicit rollback after filesystem publication but before ledger commit. The
 * interrupted immutable generation and observations remain recovery evidence;
 * only the previously verified ready set is restored. No adoptions are invented.
 */
export async function recoverProvenanceDailyPublication(
  ledger: ProvenanceLedger,
  runId: string,
): Promise<
  | { readonly kind: "rolled_back"; readonly evidencePath: string }
  | { readonly kind: "recovery_required"; readonly reason: string }
> {
  const run = ledger.getRun(runId)
  const entry = ledger.getPublicationEntry(runId)
  if (
    run?.status !== "interrupted" ||
    (entry?.phase !== "published" && entry?.phase !== "archived")
  )
    return { kind: "recovery_required", reason: "publication_not_recoverable" }
  const workspace = ledger.getWorkspace(run.workspaceId)
  if (
    workspace === null ||
    (ledger.getActiveBaseline(run.workspaceId)?.run.id ?? null) !== run.parentRunId
  )
    return { kind: "recovery_required", reason: "workspace_advanced" }
  try {
    const detail = RecoveryDetail.parse(JSON.parse(entry.detail))
    const outputRoot = await canonicalizePotentialPath(workspace.outputRoot)
    if (
      dirname(detail.currentPath) !== outputRoot ||
      dirname(detail.workingPath) !== join(outputRoot, ".working") ||
      workspace.currentRoot === detail.workingPath
    )
      return { kind: "recovery_required", reason: "wrong_root" }
    const original = await overlayRoot(workspace.originalRoot)
    const current = await overlayRoot(workspace.currentRoot)
    if (
      original?.rootIdentity !== workspace.originalRootIdentity ||
      current?.rootIdentity !== workspace.currentRootIdentity
    )
      return { kind: "recovery_required", reason: "wrong_root" }
    const interrupted = await readDailyManifest(detail.workingPath)
    if (
      interrupted === null ||
      interrupted.workspaceId !== workspace.id ||
      interrupted.readyPath !== detail.currentPath ||
      !(await verifyDailyReady(interrupted))
    )
      return { kind: "recovery_required", reason: "output_changed" }
    const previous = await readDailyManifest(workspace.currentRoot)
    if (previous === null) {
      if (detail.archivedPath !== null)
        return { kind: "recovery_required", reason: "archive_unverified" }
    } else {
      if (
        detail.archivedPath === null ||
        (await canonicalizePotentialPath(detail.archivedPath)) !== detail.archivedPath
      )
        return { kind: "recovery_required", reason: "archive_unverified" }
      const entries = await readdir(detail.archivedPath, { withFileTypes: true })
      if (
        entries.length !== 1 ||
        entries[0]?.name !== basename(previous.readyPath) ||
        !entries[0].isDirectory() ||
        entries[0].isSymbolicLink() ||
        !(await verifyDailyReady(previous, join(detail.archivedPath, basename(previous.readyPath))))
      )
        return { kind: "recovery_required", reason: "archive_unverified" }
    }
    let journaled = false
    const restored = await finalizePublication({
      archived: detail.archivedPath !== null,
      swapVerified: false,
      paths: { currentPath: detail.currentPath, archivedPath: detail.archivedPath, outputRoot },
      notify: async (phase) => {
        ledger.recordPublicationPhase({ runId, phase, detail: entry.detail })
        journaled = true
        return true
      },
    })
    if (!journaled || restored.ok || restored.error.kind !== "output_failed")
      return { kind: "recovery_required", reason: "rollback_failed" }
    await ledger.createVerifiedBackup()
    return { kind: "rolled_back", evidencePath: detail.workingPath }
  } catch {
    return { kind: "recovery_required", reason: "recovery_verification_failed" }
  }
}
