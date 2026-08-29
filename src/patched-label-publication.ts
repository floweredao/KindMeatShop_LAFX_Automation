import { rm } from "node:fs/promises"
import {
  OUTPUT_PHASE,
  type OutputPhase,
  type PatchedLabelOutputError,
} from "./patched-label-output-contract.ts"
import { restoreArchivedDirectories } from "./patched-label-output-verification.ts"

export type PublicationPaths = {
  readonly archivedPath: string | null
  readonly currentPath: string
  readonly outputRoot: string
}

export type PublicationFinalizationInput = {
  readonly archived: boolean
  readonly notify: (phase: OutputPhase) => Promise<boolean>
  readonly paths: PublicationPaths
  readonly swapVerified: boolean
}

export type PublicationFinalization =
  | { readonly ok: true }
  | { readonly error: PatchedLabelOutputError; readonly ok: false }

async function firstRejectedPhase(
  notify: (phase: OutputPhase) => Promise<boolean>,
  archived: boolean,
): Promise<OutputPhase | null> {
  const phases = archived
    ? [OUTPUT_PHASE.published, OUTPUT_PHASE.archived]
    : [OUTPUT_PHASE.published]
  for (const phase of phases) {
    if (!(await notify(phase))) {
      return phase
    }
  }
  return null
}

async function rollbackPublishedOutput(paths: PublicationPaths): Promise<boolean> {
  try {
    await rm(paths.currentPath, { force: true, recursive: true })
    if (paths.archivedPath !== null) {
      await restoreArchivedDirectories(paths.archivedPath, paths.outputRoot)
    }
    return true
  } catch {
    return false
  }
}

/**
 * Runs the post-swap protocol: journal `published` (then `archived`), and on a
 * failed verification or a rejected journal entry restore the previous output
 * and journal `rolled_back`. A failed restore preserves the recovery evidence.
 */
export async function finalizePublication(
  input: PublicationFinalizationInput,
): Promise<PublicationFinalization> {
  const rejectedPhase = input.swapVerified
    ? await firstRejectedPhase(input.notify, input.archived)
    : null
  if (input.swapVerified && rejectedPhase === null) {
    return { ok: true }
  }
  if (!(await rollbackPublishedOutput(input.paths))) {
    return {
      ok: false,
      error: {
        kind: "rollback_failed",
        recoveryPath: input.paths.archivedPath ?? input.paths.currentPath,
      },
    }
  }
  await input.notify(OUTPUT_PHASE.rolledBack)
  return rejectedPhase === null
    ? { ok: false, error: { kind: "output_failed" } }
    : { ok: false, error: { kind: "publication_journal_failed", phase: rejectedPhase } }
}
