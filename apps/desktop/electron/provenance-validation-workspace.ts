import { lstat, realpath } from "node:fs/promises"
import { basename, dirname } from "node:path"
import type { OverlaySourceRoot } from "../../../src/label-source-overlay-contract.ts"
import {
  INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME,
  PATCHED_LABEL_DIRECTORY_NAME,
} from "../../../src/patched-label-output-contract.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import type { ProvenanceRoots } from "./provenance-validation-contract.ts"
import {
  type ProvenanceBlockedReason,
  resolveRootIdentity,
  workspaceIdFor,
} from "./provenance-validation-observations.ts"

export type ResolvedWorkspace = {
  readonly current: OverlaySourceRoot | null
  readonly enrolled: boolean
  readonly original: OverlaySourceRoot
  readonly previousBackupRecovery: PreviousBackupRecoveryBinding | null
  readonly workspaceId: string
}

export type PreviousBackupRecoveryBinding = {
  readonly candidate: OverlaySourceRoot
  readonly expectedCurrentRoot: string
  readonly expectedCurrentRootIdentity: string
  readonly expectedOriginalRootIdentity: string
  readonly workspaceId: string
}

export type WorkspaceResolution =
  | { readonly ok: true; readonly value: ResolvedWorkspace }
  | { readonly ok: false; readonly reason: ProvenanceBlockedReason }

export async function overlayRoot(rootPath: string): Promise<OverlaySourceRoot | null> {
  try {
    const supplied = await lstat(rootPath)
    if (!supplied.isDirectory() || supplied.isSymbolicLink()) return null
    const canonical = await realpath(rootPath)
    return { rootIdentity: await resolveRootIdentity(canonical), rootPath: canonical }
  } catch {
    return null
  }
}

function isManagedCurrentDirectory(rootPath: string): boolean {
  const escaped = [PATCHED_LABEL_DIRECTORY_NAME, INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME].map(
    (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  )
  return new RegExp(`^(?:${escaped.join("|")})(?:_\\d{2}\\.\\d{2}\\.\\d{2})?$`).test(
    basename(rootPath),
  )
}

/**
 * The stored workspace is authoritative once enrolled: the caller's current
 * root is only a first-enrollment seed, and a committed current root that
 * disappeared or changed identity blocks instead of silently falling back.
 */
export async function resolveWorkspace(
  ledger: ProvenanceLedger,
  roots: ProvenanceRoots,
): Promise<WorkspaceResolution> {
  const original = await overlayRoot(roots.originalRoot)
  if (original === null) {
    return { ok: false, reason: "label_folder_failed" }
  }
  const workspaceId = workspaceIdFor(original.rootPath)
  const stored = ledger.getWorkspace(workspaceId)
  if (stored === null) {
    if (roots.currentRoot === null) {
      return {
        ok: true,
        value: {
          current: null,
          enrolled: false,
          original,
          previousBackupRecovery: null,
          workspaceId,
        },
      }
    }
    const seeded = await overlayRoot(roots.currentRoot)
    return seeded === null
      ? { ok: false, reason: "wrong_root" }
      : {
          ok: true,
          value: {
            current: seeded,
            enrolled: false,
            original,
            previousBackupRecovery: null,
            workspaceId,
          },
        }
  }
  if (stored.originalRootIdentity !== original.rootIdentity) {
    return { ok: false, reason: "wrong_root" }
  }
  if (stored.currentRoot === stored.originalRoot) {
    return {
      ok: true,
      value: {
        current: null,
        enrolled: true,
        original,
        previousBackupRecovery: null,
        workspaceId,
      },
    }
  }
  const committed = await overlayRoot(stored.currentRoot)
  if (committed === null || committed.rootIdentity !== stored.currentRootIdentity) {
    const recovery = ledger.getPreviousBackupRecovery(workspaceId)
    if (recovery === null || roots.currentRoot === null) {
      return { ok: false, reason: "wrong_root" }
    }
    const recovered = await overlayRoot(roots.currentRoot)
    let requestedOutputRoot: string
    let storedOutputRoot: string
    try {
      requestedOutputRoot = await realpath(roots.outputRoot)
      storedOutputRoot = await realpath(stored.outputRoot)
    } catch {
      return { ok: false, reason: "wrong_root" }
    }
    if (
      recovered === null ||
      requestedOutputRoot !== storedOutputRoot ||
      dirname(recovered.rootPath) !== storedOutputRoot ||
      !isManagedCurrentDirectory(recovered.rootPath)
    ) {
      return { ok: false, reason: "wrong_root" }
    }
    if (recovery.candidateRoot !== null || recovery.candidateRootIdentity !== null) {
      return recovery.candidateRoot === recovered.rootPath &&
        recovery.candidateRootIdentity === recovered.rootIdentity
        ? {
            ok: true,
            value: {
              current: recovered,
              enrolled: true,
              original,
              previousBackupRecovery: null,
              workspaceId,
            },
          }
        : { ok: false, reason: "wrong_root" }
    }
    return {
      ok: true,
      value: {
        current: recovered,
        enrolled: true,
        original,
        previousBackupRecovery: {
          candidate: recovered,
          expectedCurrentRoot: stored.currentRoot,
          expectedCurrentRootIdentity: stored.currentRootIdentity,
          expectedOriginalRootIdentity: stored.originalRootIdentity,
          workspaceId,
        },
        workspaceId,
      },
    }
  }
  return {
    ok: true,
    value: {
      current: committed,
      enrolled: true,
      original,
      previousBackupRecovery: null,
      workspaceId,
    },
  }
}

export function enrollWorkspace(
  ledger: ProvenanceLedger,
  workspace: ResolvedWorkspace,
  outputRoot: string,
): void {
  if (workspace.enrolled) {
    return
  }
  ledger.createWorkspace({
    currentRoot: workspace.current?.rootPath ?? workspace.original.rootPath,
    currentRootIdentity: workspace.current?.rootIdentity ?? workspace.original.rootIdentity,
    id: workspace.workspaceId,
    originalRoot: workspace.original.rootPath,
    originalRootIdentity: workspace.original.rootIdentity,
    outputRoot,
    outputRootIdentity: null,
  })
}
