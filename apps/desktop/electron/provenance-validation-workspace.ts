import { realpath } from "node:fs/promises"
import type { OverlaySourceRoot } from "../../../src/label-source-overlay-contract.ts"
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
  readonly workspaceId: string
}

export type WorkspaceResolution =
  | { readonly ok: true; readonly value: ResolvedWorkspace }
  | { readonly ok: false; readonly reason: ProvenanceBlockedReason }

export async function overlayRoot(rootPath: string): Promise<OverlaySourceRoot | null> {
  try {
    const canonical = await realpath(rootPath)
    return { rootIdentity: await resolveRootIdentity(canonical), rootPath: canonical }
  } catch {
    return null
  }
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
      return { ok: true, value: { current: null, enrolled: false, original, workspaceId } }
    }
    const seeded = await overlayRoot(roots.currentRoot)
    return seeded === null
      ? { ok: false, reason: "wrong_root" }
      : { ok: true, value: { current: seeded, enrolled: false, original, workspaceId } }
  }
  if (stored.originalRootIdentity !== original.rootIdentity) {
    return { ok: false, reason: "wrong_root" }
  }
  if (stored.currentRoot === stored.originalRoot) {
    return { ok: true, value: { current: null, enrolled: true, original, workspaceId } }
  }
  const committed = await overlayRoot(stored.currentRoot)
  if (committed === null || committed.rootIdentity !== stored.currentRootIdentity) {
    return { ok: false, reason: "wrong_root" }
  }
  return { ok: true, value: { current: committed, enrolled: true, original, workspaceId } }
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

/** Promotes a verified publication to the workspace's committed current root. */
export async function advanceWorkspaceCurrentRoot(
  ledger: ProvenanceLedger,
  workspaceId: string,
  publishedPath: string,
): Promise<boolean> {
  const stored = ledger.getWorkspace(workspaceId)
  if (stored === null) {
    return false
  }
  const published = await overlayRoot(publishedPath)
  if (published === null) {
    return false
  }
  ledger.createWorkspace({
    ...stored,
    currentRoot: published.rootPath,
    currentRootIdentity: published.rootIdentity,
    outputRootIdentity: published.rootIdentity,
  })
  return true
}
