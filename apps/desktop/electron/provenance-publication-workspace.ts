import { realpath } from "node:fs/promises"
import type { DailyLabelPublication } from "../../../src/patched-label-daily.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import { workspaceIdFor } from "./provenance-validation-observations.ts"

/** Resolves enrolled/migrated identity; completion-history paths are never seeds. */
export async function provenancePublicationContext(
  ledger: ProvenanceLedger,
  originalRoot: string,
  excludedRelativePaths: readonly string[] = [],
): Promise<DailyLabelPublication> {
  const canonical = await realpath(originalRoot)
  const stored = ledger.getWorkspaceForOriginalRoot(canonical)
  const workspaceId = stored?.id ?? workspaceIdFor(canonical)
  return {
    workspaceId,
    currentRoot:
      stored === null || stored.currentRoot === stored.originalRoot ? null : stored.currentRoot,
    excludedRelativePaths,
  }
}
