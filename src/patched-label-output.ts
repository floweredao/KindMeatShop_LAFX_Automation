import { lstat, mkdir, realpath, rm, writeFile } from "node:fs/promises"
import { dirname, join, relative, resolve, sep } from "node:path"
import { z } from "zod"
import { publishManagedLabelDirectory } from "./patched-label-archive.ts"
import { writeDailyPatchedLabelDirectory } from "./patched-label-daily.ts"
import {
  INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME,
  notifyOutputPhase,
  OUTPUT_PHASE,
  type OutputPhase,
  type OutputPhaseEvent,
  PATCHED_LABEL_DIRECTORY_NAME,
  PATCHED_LABEL_OUTPUT_KIND,
  type PatchedLabelOutputResult,
  patchedLabelDirectoryBaseName,
  patchedLabelDirectoryName,
  type WritePatchedLabelDirectoryInput,
} from "./patched-label-output-contract.ts"
import { readImmutableLabels } from "./patched-label-unchanged.ts"

export { archivePathsShareVolume } from "./archive-volume-preflight.ts"

import { preparedDirectoryMatches } from "./patched-label-output-verification.ts"
import {
  canonicalizePotentialPath,
  pathIsWithin,
  pathsOverlap,
} from "./patched-label-path-safety.ts"
import { maximumPreparedLabelBytes, preparePatchedLabels } from "./patched-label-preparation.ts"
import { finalizePublication } from "./patched-label-publication.ts"
import {
  isManagedTransientEntryName,
  recoverInterruptedPatchedLabelOutput,
} from "./patched-label-recovery.ts"
import { verifySourceSnapshot } from "./source-integrity.ts"

export type {
  PatchedLabelOutputError,
  PatchedLabelOutputKind,
  PatchedLabelOutputResult,
  WritePatchedLabelDirectoryInput,
} from "./patched-label-output-contract.ts"
export {
  INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME,
  PATCHED_LABEL_DIRECTORY_NAME,
  PATCHED_LABEL_OUTPUT_KIND,
}

const PathSchema = z.string().trim().min(1)
const SessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u)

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
  if (input.publication !== undefined)
    return await writeDailyPatchedLabelDirectory(
      { ...input, outputDirectory: outputDirectory.data, sourceRootPath: sourceRootPath.data },
      input.publication,
    )
  const sourceRoot = resolve(sourceRootPath.data)
  const outputKind = input.outputKind ?? PATCHED_LABEL_OUTPUT_KIND.bulk
  const baseName = patchedLabelDirectoryBaseName(outputKind)
  const directoryName = patchedLabelDirectoryName(outputKind, input.outputDate)
  const reportedOutputRoot = resolve(outputDirectory.data)
  const reportedArchiveRoot = resolve(input.archiveDirectory ?? join(reportedOutputRoot, "archive"))
  const reportedCurrentPath = join(reportedOutputRoot, directoryName)
  const reportedArchivePath = join(reportedArchiveRoot, `${baseName}_보관_${sessionId.data}`)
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
  const prepared =
    input.labels.length === 0 && input.publishEmpty
      ? { ok: true as const, labels: [], failedFiles: [] }
      : await preparePatchedLabels({
          labels: input.labels,
          patches: input.patches,
          sourceRootPath: sourceRoot,
        })
  if (!prepared.ok) return prepared
  const unchangedPaths = new Set(input.unchangedRelativePaths ?? [])
  let unchanged: Awaited<ReturnType<typeof readImmutableLabels>>
  try {
    unchanged = await readImmutableLabels(
      sourceRoot,
      input.labels.filter((label) => unchangedPaths.has(label.relativePath)),
    )
    if (
      unchanged.length !== unchangedPaths.size ||
      prepared.labels.some((label) => unchangedPaths.has(label.relativePath))
    )
      return { ok: false, error: { kind: "output_failed" } }
  } catch {
    return { ok: false, error: { kind: "source_changed", source: "labels" } }
  }
  const publicationLabels = [...prepared.labels, ...unchanged]
  let preparedBytes = 0
  for (const label of publicationLabels) {
    if (label.bytes.byteLength > maximumPreparedLabelBytes - preparedBytes) {
      return { ok: false, error: { kind: "prepared_size_exceeded" } }
    }
    preparedBytes += label.bytes.byteLength
  }
  const modifiedFiles = prepared.labels.map((label) => label.relativePath)
  if (publicationLabels.length === 0 && !input.publishEmpty) {
    return {
      archivedOutputs: [],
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
    for (const label of publicationLabels) {
      const destination = join(temporaryPath, ...label.relativePath.split("/"))
      await mkdir(dirname(destination), { recursive: true })
      await writeFile(destination, label.bytes, { flag: "wx" })
    }
    await input.beforeSourceVerification?.()
    const sourceVerification = await verifySourceSnapshot(
      sourceRoot,
      input.sourceSnapshot ?? { labels: input.labels },
    )
    if (!sourceVerification.ok) {
      return { ok: false, error: { kind: "source_changed", source: sourceVerification.source } }
    }
    const externalVerification = await input.verifyExternalSources?.()
    if (externalVerification !== undefined && !externalVerification.ok) {
      return { ok: false, error: { kind: "source_changed", source: externalVerification.source } }
    }
    if (!(await preparedDirectoryMatches(temporaryPath, publicationLabels))) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    const preparedJournaled = await notifyOutputPhase(input.observeOutputPhase, {
      archivedPath: null,
      currentPath: reportedCurrentPath,
      modifiedFiles,
      phase: OUTPUT_PHASE.prepared,
    })
    if (!preparedJournaled) {
      return {
        ok: false,
        error: { kind: "publication_journal_failed", phase: OUTPUT_PHASE.prepared },
      }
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
    await input.afterPublicationSwap?.(currentPath)
    const reportedArchivedPath = publication.archivedPath === null ? null : reportedArchivePath
    const phaseEvent = (phase: OutputPhase): OutputPhaseEvent => ({
      archivedPath: reportedArchivedPath,
      currentPath: reportedCurrentPath,
      modifiedFiles,
      phase,
    })
    const finalized = await finalizePublication({
      archived: reportedArchivedPath !== null,
      notify: (phase) => notifyOutputPhase(input.observeOutputPhase, phaseEvent(phase)),
      paths: { archivedPath: publication.archivedPath, currentPath, outputRoot },
      swapVerified: await preparedDirectoryMatches(currentPath, publicationLabels),
    })
    if (!finalized.ok) {
      return { ok: false, error: finalized.error }
    }
    return {
      archivedCount: publication.archivedCount,
      archivedOutputs: publication.archivedNames.map((name) => ({
        fromPath: join(reportedOutputRoot, name),
        toPath: join(reportedArchivePath, name),
      })),
      archivedPath: reportedArchivedPath,
      copiedCount: unchanged.length,
      currentPath: reportedCurrentPath,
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
