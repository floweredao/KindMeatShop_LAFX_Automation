import { lstat, mkdir, realpath, rm, writeFile } from "node:fs/promises"
import { dirname, join, relative, resolve, sep } from "node:path"
import type { Temporal } from "@js-temporal/polyfill"
import { z } from "zod"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelPatch } from "./label-patch.ts"
import { publishManagedLabelDirectory } from "./patched-label-archive.ts"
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
export const PATCHED_LABEL_DIRECTORY_NAME = "이력번호(라벨지)"
export const INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME = "이력번호(라벨지)_개별"

export const PATCHED_LABEL_OUTPUT_KIND = {
  bulk: "bulk",
  individual: "individual",
} as const

export type PatchedLabelOutputKind =
  (typeof PATCHED_LABEL_OUTPUT_KIND)[keyof typeof PATCHED_LABEL_OUTPUT_KIND]

const PathSchema = z.string().trim().min(1)
const SessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u)

export type WritePatchedLabelDirectoryInput = {
  readonly archiveDirectory?: string
  readonly labels: readonly LabelFile[]
  readonly outputDate?: Temporal.PlainDate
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
  | { readonly kind: "cross_volume_archive" }
  | { readonly kind: "output_failed" }
  | { readonly kind: "recovery_failed"; readonly recoveryPath: string }
  | { readonly kind: "rollback_failed"; readonly recoveryPath: string }

export type PatchedLabelOutputResult =
  | {
      readonly archivedPath: string | null
      readonly archivedCount: number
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

function outputDirectoryBaseName(kind: PatchedLabelOutputKind): string {
  return kind === PATCHED_LABEL_OUTPUT_KIND.individual
    ? INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME
    : PATCHED_LABEL_DIRECTORY_NAME
}

function outputDirectoryName(
  kind: PatchedLabelOutputKind,
  outputDate: Temporal.PlainDate | undefined,
): string {
  const baseName = outputDirectoryBaseName(kind)
  if (outputDate === undefined) {
    return baseName
  }
  const year = String(outputDate.year % 100).padStart(2, "0")
  const month = String(outputDate.month).padStart(2, "0")
  const day = String(outputDate.day).padStart(2, "0")
  return `${baseName}_${year}.${month}.${day}`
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
  const outputKind = input.outputKind ?? PATCHED_LABEL_OUTPUT_KIND.bulk
  const baseName = outputDirectoryBaseName(outputKind)
  const directoryName = outputDirectoryName(outputKind, input.outputDate)
  const reportedOutputRoot = resolve(outputDirectory.data)
  const reportedArchiveRoot = resolve(input.archiveDirectory ?? join(reportedOutputRoot, "archive"))
  let outputRoot: string
  let archiveRoot: string
  let sourceCanonical: string
  try {
    outputRoot = await canonicalizePotentialPath(outputDirectory.data)
    archiveRoot = await canonicalizePotentialPath(reportedArchiveRoot)
    sourceCanonical = await realpath(sourceRoot)
  } catch {
    return { ok: false, error: { kind: "invalid_output_path" } }
  }
  const currentPath = join(outputRoot, directoryName)
  const temporaryPath = join(outputRoot, `.${baseName}.${sessionId.data}.tmp`)
  const recoveryPath = join(outputRoot, `.${baseName}.previous.${sessionId.data}`)
  const managedPaths = [currentPath, archiveRoot, temporaryPath, recoveryPath]
  const sourceRelativeToOutput = relative(outputRoot, sourceCanonical)
  const sourceFirstSegment = sourceRelativeToOutput.split(sep).at(0)
  const sourceUsesTransientName =
    pathIsWithin(outputRoot, sourceCanonical) &&
    sourceFirstSegment !== undefined &&
    isManagedTransientEntryName(sourceFirstSegment, baseName)
  if (
    archiveRoot === outputRoot ||
    managedPaths.some((path) => pathsOverlap(sourceCanonical, path)) ||
    [currentPath, temporaryPath, recoveryPath].some((path) => pathsOverlap(archiveRoot, path)) ||
    sourceUsesTransientName
  ) {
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
      archivedCount: 0,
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
    const recovery = await recoverInterruptedPatchedLabelOutput(outputRoot, baseName)
    if (!recovery.ok) {
      return recovery
    }
    const temporaryEntry = await inspectOutputEntry(temporaryPath)
    const recoveryEntry = await inspectOutputEntry(recoveryPath)
    if (temporaryEntry !== "missing" || recoveryEntry !== "missing") {
      return { ok: false, error: { kind: "output_failed" } }
    }
    await mkdir(temporaryPath)
    temporaryCreated = true
    for (const label of prepared.labels) {
      const destination = join(temporaryPath, ...label.relativePath.split("/"))
      await mkdir(dirname(destination), { recursive: true })
      await writeFile(destination, label.bytes, { flag: "wx" })
    }
    const publication = await publishManagedLabelDirectory({
      archiveRoot,
      baseName,
      currentPath,
      outputRoot,
      recoveryPath,
      sessionId: sessionId.data,
      temporaryPath,
    })
    if (!publication.ok) {
      return publication
    }
    temporaryCreated = false
    return {
      archivedCount: publication.archivedCount,
      archivedPath:
        publication.archivedPath === null
          ? null
          : join(reportedArchiveRoot, `${baseName}_보관_${sessionId.data}`),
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
