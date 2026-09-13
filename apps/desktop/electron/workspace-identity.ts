import { lstat, realpath } from "node:fs/promises"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import { workspaceIdFor } from "./provenance-validation-observations.ts"

export type WorkspaceIdentity = {
  readonly canonicalRoot: string
  readonly workspaceId: string
}

/**
 * The desktop-side workspace key: a ledger-enrolled or migrated root keeps its stored ID,
 * otherwise the canonical-root hash the ledger will assign on enrollment. Exclusions,
 * links and completion entries therefore share the ledger's identity. A blank, missing,
 * linked or non-directory label folder yields no workspace instead of a guessed one.
 */
export async function resolveWorkspaceIdentity(
  labelFolder: string,
  ledger: Pick<ProvenanceLedger, "getWorkspaceForOriginalRoot"> | null = null,
): Promise<WorkspaceIdentity | null> {
  const configured = labelFolder.trim()
  if (configured === "") return null
  try {
    const entry = await lstat(configured)
    if (entry.isSymbolicLink() || !entry.isDirectory()) return null
    const canonicalRoot = await realpath(configured)
    const stored = ledger?.getWorkspaceForOriginalRoot(canonicalRoot) ?? null
    return { canonicalRoot, workspaceId: stored?.id ?? workspaceIdFor(canonicalRoot) }
  } catch {
    return null
  }
}
