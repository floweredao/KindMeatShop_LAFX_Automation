import { mkdir, rename, rm } from "node:fs/promises"

type RenameEntry = (source: string, destination: string) => Promise<void>
type MakeDirectory = (path: string) => Promise<void>
type RemoveEntry = (path: string) => Promise<void>

type SwapPatchedLabelDirectoryInput = {
  readonly currentExists: boolean
  readonly currentPath: string
  readonly recoveryPath: string
  readonly temporaryPath: string
}

export type PatchedLabelSwapResult =
  | { readonly ok: true }
  | { readonly error: { readonly kind: "output_failed" }; readonly ok: false }
  | {
      readonly error: { readonly kind: "rollback_failed"; readonly recoveryPath: string }
      readonly ok: false
    }

export async function swapPatchedLabelDirectory(
  input: SwapPatchedLabelDirectoryInput,
  renameEntry: RenameEntry = rename,
): Promise<PatchedLabelSwapResult> {
  if (input.currentExists) {
    await renameEntry(input.currentPath, input.recoveryPath)
  }
  try {
    await renameEntry(input.temporaryPath, input.currentPath)
  } catch (error) {
    if (input.currentExists) {
      try {
        await renameEntry(input.recoveryPath, input.currentPath)
      } catch {
        return {
          ok: false,
          error: { kind: "rollback_failed", recoveryPath: input.recoveryPath },
        }
      }
    }
    if (error instanceof Error) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    throw error
  }
  return { ok: true }
}

type ArchivePreviousInput = {
  readonly archiveRoot: string
  readonly archivedPath: string
  readonly currentPath: string
  readonly recoveryPath: string
  readonly temporaryPath: string
}

type ArchiveOperations = {
  readonly makeDirectory: MakeDirectory
  readonly removeEntry: RemoveEntry
  readonly renameEntry: RenameEntry
}

const defaultArchiveOperations: ArchiveOperations = {
  makeDirectory: async (path) => {
    await mkdir(path, { recursive: true })
  },
  removeEntry: async (path) => rm(path, { force: true, recursive: true }),
  renameEntry: rename,
}

export async function archivePreviousPatchedLabelDirectory(
  input: ArchivePreviousInput,
  operations: ArchiveOperations = defaultArchiveOperations,
): Promise<
  | PatchedLabelSwapResult
  | {
      readonly error: { readonly kind: "recovery_failed"; readonly recoveryPath: string }
      readonly ok: false
    }
> {
  try {
    await operations.makeDirectory(input.archiveRoot)
    await operations.renameEntry(input.recoveryPath, input.archivedPath)
    return { ok: true }
  } catch (error) {
    try {
      await operations.renameEntry(input.currentPath, input.temporaryPath)
      await operations.renameEntry(input.recoveryPath, input.currentPath)
    } catch {
      return {
        ok: false,
        error: { kind: "rollback_failed", recoveryPath: input.recoveryPath },
      }
    }
    try {
      await operations.removeEntry(input.temporaryPath)
    } catch {
      return {
        ok: false,
        error: { kind: "recovery_failed", recoveryPath: input.temporaryPath },
      }
    }
    if (error instanceof Error) {
      return {
        ok: false,
        error: { kind: "recovery_failed", recoveryPath: input.recoveryPath },
      }
    }
    throw error
  }
}
