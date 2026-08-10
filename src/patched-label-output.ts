import { lstat, mkdir, realpath, rm, writeFile } from "node:fs/promises"
import { dirname, join, relative, resolve, sep } from "node:path"
import { z } from "zod"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelPatch } from "./label-patch.ts"
import {
  canonicalizePotentialPath,
  pathIsWithin,
  pathsOverlap,
} from "./patched-label-path-safety.ts"
import type {
  PatchedLabelFileFailure,
  PatchedLabelPreparationError,
} from "./patched-label-preparation.ts"
import { preparePatchedLabels } from "./patched-label-preparation.ts"
import {
  isManagedTransientEntryName,
  recoverInterruptedPatchedLabelOutput,
} from "./patched-label-recovery.ts"
import {
  archivePreviousPatchedLabelDirectory,
  swapPatchedLabelDirectory,
} from "./patched-label-swap.ts"

export const PATCHED_LABEL_DIRECTORY_NAME = "KindMeat_Patched_Labels"
export const INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME = "KindMeat_Individual_Labels"

export const PATCHED_LABEL_OUTPUT_KIND = {
  bulk: "bulk",
  individual: "individual",
} as const

export type PatchedLabelOutputKind =
  (typeof PATCHED_LABEL_OUTPUT_KIND)[keyof typeof PATCHED_LABEL_OUTPUT_KIND]

const PathSchema = z.string().trim().min(1)
const SessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u)

export type WritePatchedLabelDirectoryInput = {
  readonly labels: readonly LabelFile[]
  readonly outputDirectory: string
  readonly outputKind?: PatchedLabelOutputKind
  readonly patches: readonly LabelPatch[]
  readonly sessionId: string
  readonly sourceRootPath: string
}

export type PatchedLabelOutputError =
  | { readonly kind: "invalid_output_path" }
  | { readonly kind: "invalid_session_id" }
  | PatchedLabelPreparationError
  | { readonly kind: "output_failed" }
  | { readonly kind: "recovery_failed"; readonly recoveryPath: string }
  | { readonly kind: "rollback_failed"; readonly recoveryPath: string }

export type PatchedLabelOutputResult =
  | {
      readonly archivedPath: string | null
      readonly copiedCount: number
      readonly currentPath: string | null
      readonly editedCount: number
      readonly failedFiles: readonly PatchedLabelFileFailure[]
      readonly modifiedFiles: readonly string[]
      readonly ok: true
    }
  | { readonly error: PatchedLabelOutputError; readonly ok: false }

type OutputEntryState = "directory" | "missing" | "other"

async function inspectOutputEntry(path: string): Promise<OutputEntryState> {
  try {
    const entry = await lstat(path)
    return entry.isDirectory() && !entry.isSymbolicLink() ? "directory" : "other"
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return "missing"
    }
    throw error
  }
}

function outputDirectoryName(kind: PatchedLabelOutputKind): string {
  return kind === PATCHED_LABEL_OUTPUT_KIND.individual
    ? INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME
    : PATCHED_LABEL_DIRECTORY_NAME
}

export async function writePatchedLabelDirectory(
  input: WritePatchedLabelDirectoryInput,
): Promise<PatchedLabelOutputResult> {
  const outputDirectory = PathSchema.safeParse(input.outputDirectory)
  const sourceRootPath = PathSchema.safeParse(input.sourceRootPath)
  if (!outputDirectory.success || !sourceRootPath.success) {
    return { ok: false, error: { kind: "invalid_output_path" } }
  }
  const sessionId = SessionIdSchema.safeParse(input.sessionId)
  if (!sessionId.success) {
    return { ok: false, error: { kind: "invalid_session_id" } }
  }
  const sourceRoot = resolve(sourceRootPath.data)
  const directoryName = outputDirectoryName(input.outputKind ?? PATCHED_LABEL_OUTPUT_KIND.bulk)
  const reportedOutputRoot = resolve(outputDirectory.data)
  let outputRoot: string
  let sourceCanonical: string
  try {
    outputRoot = await canonicalizePotentialPath(outputDirectory.data)
    sourceCanonical = await realpath(sourceRoot)
  } catch {
    return { ok: false, error: { kind: "invalid_output_path" } }
  }
  const currentPath = join(outputRoot, directoryName)
  const archiveRoot = join(outputRoot, "archive")
  const archivedPath = join(archiveRoot, `${directoryName}.${sessionId.data}`)
  const temporaryPath = join(outputRoot, `.${directoryName}.${sessionId.data}.tmp`)
  const recoveryPath = join(outputRoot, `.${directoryName}.previous.${sessionId.data}`)
  const managedPaths = [currentPath, archivedPath, temporaryPath, recoveryPath]
  const sourceRelativeToOutput = relative(outputRoot, sourceCanonical)
  const sourceFirstSegment = sourceRelativeToOutput.split(sep).at(0)
  const sourceUsesTransientName =
    pathIsWithin(outputRoot, sourceCanonical) &&
    sourceFirstSegment !== undefined &&
    isManagedTransientEntryName(sourceFirstSegment, directoryName)
  if (managedPaths.some((path) => pathsOverlap(sourceCanonical, path)) || sourceUsesTransientName) {
    return { ok: false, error: { kind: "invalid_output_path" } }
  }
  const prepared = await preparePatchedLabels({
    labels: input.labels,
    patches: input.patches,
    sourceRootPath: sourceRoot,
  })
  if (!prepared.ok) {
    return prepared
  }
  const modifiedFiles = prepared.labels.map((label) => label.relativePath)
  if (prepared.labels.length === 0) {
    return {
      archivedPath: null,
      copiedCount: 0,
      currentPath: null,
      editedCount: 0,
      failedFiles: prepared.failedFiles,
      modifiedFiles,
      ok: true,
    }
  }

  let temporaryCreated = false
  try {
    await mkdir(outputRoot, { recursive: true })
    if (
      (await inspectOutputEntry(outputRoot)) !== "directory" ||
      (await realpath(outputRoot)) !== outputRoot
    ) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    const recovery = await recoverInterruptedPatchedLabelOutput(outputRoot, directoryName)
    if (!recovery.ok) {
      return recovery
    }
    const currentEntry = await inspectOutputEntry(currentPath)
    const temporaryEntry = await inspectOutputEntry(temporaryPath)
    const archiveEntry = await inspectOutputEntry(archivedPath)
    const recoveryEntry = await inspectOutputEntry(recoveryPath)
    if (
      currentEntry === "other" ||
      temporaryEntry !== "missing" ||
      archiveEntry !== "missing" ||
      recoveryEntry !== "missing"
    ) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    const currentExists = currentEntry === "directory"
    if (currentExists) {
      await mkdir(archiveRoot, { recursive: true })
      if (
        (await inspectOutputEntry(archiveRoot)) !== "directory" ||
        (await realpath(archiveRoot)) !== archiveRoot
      ) {
        return { ok: false, error: { kind: "output_failed" } }
      }
    }
    await mkdir(temporaryPath)
    temporaryCreated = true
    for (const label of prepared.labels) {
      const destination = join(temporaryPath, ...label.relativePath.split("/"))
      await mkdir(dirname(destination), { recursive: true })
      await writeFile(destination, label.bytes, { flag: "wx" })
    }
    const swap = await swapPatchedLabelDirectory({
      currentExists,
      currentPath,
      recoveryPath,
      temporaryPath,
    })
    if (!swap.ok) {
      return swap
    }
    temporaryCreated = false
    if (currentExists) {
      const archive = await archivePreviousPatchedLabelDirectory({
        archiveRoot,
        archivedPath,
        currentPath,
        recoveryPath,
        temporaryPath,
      })
      if (!archive.ok) {
        return archive
      }
    }
    return {
      archivedPath: currentExists
        ? join(reportedOutputRoot, "archive", `${directoryName}.${sessionId.data}`)
        : null,
      copiedCount: 0,
      currentPath: join(reportedOutputRoot, directoryName),
      editedCount: prepared.labels.length,
      failedFiles: prepared.failedFiles,
      modifiedFiles,
      ok: true,
    }
  } catch (error) {
    if (error instanceof Error) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    throw error
  } finally {
    if (temporaryCreated) {
      await rm(temporaryPath, { force: true, recursive: true })
    }
  }
}
