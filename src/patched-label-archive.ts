import { lstat, mkdir, readdir, realpath, rename, rm } from "node:fs/promises"
import { join } from "node:path"

type PublishManagedLabelDirectoryInput = {
  readonly archiveRoot: string
  readonly baseName: string
  readonly currentPath: string
  readonly outputRoot: string
  readonly recoveryPath: string
  readonly sessionId: string
  readonly temporaryPath: string
}

export type PublishManagedLabelDirectoryResult =
  | {
      readonly archivedCount: number
      readonly archivedNames: readonly string[]
      readonly archivedPath: string | null
      readonly ok: true
    }
  | { readonly error: { readonly kind: "output_failed" }; readonly ok: false }
  | { readonly error: { readonly kind: "cross_volume_archive" }; readonly ok: false }
  | {
      readonly error: { readonly kind: "recovery_failed"; readonly recoveryPath: string }
      readonly ok: false
    }
  | {
      readonly error: { readonly kind: "rollback_failed"; readonly recoveryPath: string }
      readonly ok: false
    }

function isPublishedDirectoryName(name: string, baseName: string): boolean {
  if (name === baseName) {
    return true
  }
  const escapedBaseName = baseName.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")
  return new RegExp(`^${escapedBaseName}_\\d{2}\\.\\d{2}\\.\\d{2}$`, "u").test(name)
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false
    }
    throw error
  }
}

async function restoreStagedDirectories(
  outputRoot: string,
  recoveryPath: string,
  names: readonly string[],
): Promise<void> {
  for (const name of names.toReversed()) {
    await rename(join(recoveryPath, name), join(outputRoot, name))
  }
  await rm(recoveryPath, { force: true, recursive: true })
}

export async function publishManagedLabelDirectory(
  input: PublishManagedLabelDirectoryInput,
): Promise<PublishManagedLabelDirectoryResult> {
  const entries = await readdir(input.outputRoot, { withFileTypes: true })
  const publishedEntries = entries
    .filter((entry) => isPublishedDirectoryName(entry.name, input.baseName))
    .sort((left, right) => left.name.localeCompare(right.name))
  if (publishedEntries.some((entry) => !entry.isDirectory() || entry.isSymbolicLink())) {
    return { ok: false, error: { kind: "output_failed" } }
  }
  const names = publishedEntries.map((entry) => entry.name)
  if (names.length === 0) {
    try {
      await rename(input.temporaryPath, input.currentPath)
      return { archivedCount: 0, archivedNames: [], archivedPath: null, ok: true }
    } catch (error) {
      if (error instanceof Error) {
        return { ok: false, error: { kind: "output_failed" } }
      }
      throw error
    }
  }

  const archivedPath = join(input.archiveRoot, `${input.baseName}_보관_${input.sessionId}`)
  if (await pathExists(archivedPath)) {
    return { ok: false, error: { kind: "output_failed" } }
  }

  await mkdir(input.recoveryPath)
  const stagedNames: string[] = []
  try {
    for (const name of names) {
      await rename(join(input.outputRoot, name), join(input.recoveryPath, name))
      stagedNames.push(name)
    }
  } catch (error) {
    try {
      await restoreStagedDirectories(input.outputRoot, input.recoveryPath, stagedNames)
    } catch {
      return {
        ok: false,
        error: { kind: "rollback_failed", recoveryPath: input.recoveryPath },
      }
    }
    if (error instanceof Error) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    throw error
  }

  try {
    await rename(input.temporaryPath, input.currentPath)
  } catch (error) {
    try {
      await restoreStagedDirectories(input.outputRoot, input.recoveryPath, names)
    } catch {
      return {
        ok: false,
        error: { kind: "rollback_failed", recoveryPath: input.recoveryPath },
      }
    }
    if (error instanceof Error) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    throw error
  }

  try {
    await mkdir(input.archiveRoot, { recursive: true })
    if ((await realpath(input.archiveRoot)) !== input.archiveRoot) {
      throw new Error("Archive directory changed while publishing")
    }
    await rename(input.recoveryPath, archivedPath)
  } catch (error) {
    try {
      await rename(input.currentPath, input.temporaryPath)
      await restoreStagedDirectories(input.outputRoot, input.recoveryPath, names)
      await rm(input.temporaryPath, { force: true, recursive: true })
    } catch {
      return {
        ok: false,
        error: { kind: "rollback_failed", recoveryPath: input.recoveryPath },
      }
    }
    if (isCrossVolumeError(error)) {
      return { ok: false, error: { kind: "cross_volume_archive" } }
    }
    if (error instanceof Error) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    throw error
  }

  return { archivedCount: names.length, archivedNames: names, archivedPath, ok: true }
}

function isCrossVolumeError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EXDEV"
}
