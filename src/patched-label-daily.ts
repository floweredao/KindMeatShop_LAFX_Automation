import { createHash } from "node:crypto"
import { lstat, mkdir, open, readdir, rename } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { z } from "zod"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import { scanLabelFolder } from "./label-inventory.ts"
import { writePatchedLabelDirectory } from "./patched-label-output.ts"
import {
  PATCHED_LABEL_DIRECTORY_NAME,
  type PatchedLabelOutputResult,
  patchedLabelDirectoryName,
  type WritePatchedLabelDirectoryInput,
} from "./patched-label-output-contract.ts"
import { preparedDirectoryMatches } from "./patched-label-output-verification.ts"
import { canonicalizePotentialPath, pathsOverlap } from "./patched-label-path-safety.ts"
import { maximumPreparedLabelBytes, preparePatchedLabels } from "./patched-label-preparation.ts"
import { type ImmutableLabelCopy, readImmutableLabels } from "./patched-label-unchanged.ts"
import { verifySourceSnapshot } from "./source-integrity.ts"

export type DailyLabelPublication = {
  readonly workspaceId: string
  readonly currentRoot: string | null
  readonly excludedRelativePaths: readonly string[]
  readonly invalidatedRelativePaths?: readonly string[]
}

const WorkspaceId = z.string().regex(/^[0-9a-f]{32}$/u)
const Manifest = z.strictObject({
  version: z.literal(1),
  workspaceId: WorkspaceId,
  day: z.iso.date(),
  readyPath: z.string().min(1),
  ready: z.array(
    z.strictObject({
      relativePath: z.string().min(1),
      sha256: z.string().regex(/^[0-9a-f]{64}$/u),
    }),
  ),
})
type DailyManifest = z.infer<typeof Manifest>
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex")

/** Chosen settings bases never become shared mutable publication directories. */
export function workspacePublicationPaths(input: {
  readonly workspaceId: string
  readonly outputDirectory: string
  readonly archiveDirectory?: string
}): { readonly outputDirectory: string; readonly archiveDirectory: string } {
  const name = `workspace-${WorkspaceId.parse(input.workspaceId)}`
  return {
    outputDirectory: join(resolve(input.outputDirectory), name),
    archiveDirectory: join(
      resolve(input.archiveDirectory || join(input.outputDirectory, "archive")),
      name,
    ),
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false
    throw error
  }
}

export async function readDailyManifest(currentRoot: string | null): Promise<DailyManifest | null> {
  if (currentRoot === null) return null
  const path = `${currentRoot}.json`
  if (!(await exists(path))) return null // verified legacy enrollment, not a daily generation
  const read = await readRegularFileWithinLimit(path, 2 * 1024 * 1024)
  if (!read.ok) throw new Error("Working generation manifest is unreadable")
  return Manifest.parse(JSON.parse(read.bytes.toString("utf8")))
}

async function writeDurable(path: string, bytes: Buffer | string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const file = await open(path, "wx", 0o600)
  try {
    await file.writeFile(bytes)
    await file.sync()
  } finally {
    await file.close()
  }
}

export async function verifyDailyReady(
  manifest: DailyManifest,
  readyPath = manifest.readyPath,
): Promise<boolean> {
  const scan = await scanLabelFolder(readyPath)
  if (!scan.ok)
    return (
      scan.error.kind === "no_label_files" &&
      manifest.ready.length === 0 &&
      (await preparedDirectoryMatches(readyPath, []))
    )
  const expected = new Map(manifest.ready.map((item) => [item.relativePath, item.sha256]))
  return (
    expected.size === manifest.ready.length &&
    scan.labels.length === expected.size &&
    scan.labels.every((label) => expected.get(label.relativePath) === label.sha256)
  )
}

/**
 * Immutable working generation first, journaled daily prepare/swap/archive second,
 * ledger pointer last (owned by provenance settlement). Interrupted generations
 * remain evidence; neither the DB nor filesystem is claimed globally atomic.
 */
export async function writeDailyPatchedLabelDirectory(
  input: WritePatchedLabelDirectoryInput,
  publication: DailyLabelPublication,
): Promise<PatchedLabelOutputResult> {
  if (
    !WorkspaceId.safeParse(publication.workspaceId).success ||
    input.outputDate === undefined ||
    !/^[A-Za-z0-9_-]{1,64}$/u.test(input.sessionId)
  )
    return { ok: false, error: { kind: "invalid_output_path" } }
  const paths = workspacePublicationPaths({ ...input, workspaceId: publication.workspaceId })
  let outputRoot: string
  let archiveRoot: string
  try {
    outputRoot = await canonicalizePotentialPath(paths.outputDirectory)
    archiveRoot = await canonicalizePotentialPath(paths.archiveDirectory)
  } catch {
    return { ok: false, error: { kind: "invalid_output_path" } }
  }
  const workingBase = join(outputRoot, ".working")
  const generation = join(workingBase, input.sessionId)
  const temporary = join(workingBase, `.${input.sessionId}.tmp`)
  const day = input.outputDate.toString()
  const readyPath = join(outputRoot, patchedLabelDirectoryName("bulk", input.outputDate))
  let working: readonly ImmutableLabelCopy[]
  let previous: DailyManifest | null
  try {
    const source = await canonicalizePotentialPath(input.sourceRootPath)
    if (
      pathsOverlap(source, readyPath) ||
      pathsOverlap(source, archiveRoot) ||
      pathsOverlap(source, generation) ||
      source === outputRoot ||
      pathsOverlap(outputRoot, archiveRoot)
    )
      return { ok: false, error: { kind: "invalid_output_path" } }
    previous = await readDailyManifest(publication.currentRoot)
    if (
      previous !== null &&
      (previous.workspaceId !== publication.workspaceId || !(await verifyDailyReady(previous)))
    )
      return { ok: false, error: { kind: "recovery_failed", recoveryPath: previous.readyPath } }
    // A missing manifest for a managed generation cannot silently reset membership.
    if (
      previous === null &&
      publication.currentRoot !== null &&
      dirname(publication.currentRoot) === workingBase
    )
      return {
        ok: false,
        error: { kind: "recovery_failed", recoveryPath: publication.currentRoot },
      }
    if (await exists(outputRoot)) {
      const unknown = (await readdir(outputRoot)).find((name) => {
        const suffix = name.slice(PATCHED_LABEL_DIRECTORY_NAME.length)
        const managed =
          name.startsWith(PATCHED_LABEL_DIRECTORY_NAME) &&
          (suffix === "" || /^_\d{2}\.\d{2}\.\d{2}$/u.test(suffix))
        return managed && join(outputRoot, name) !== previous?.readyPath
      })
      if (unknown !== undefined)
        return {
          ok: false,
          error: { kind: "recovery_failed", recoveryPath: join(outputRoot, unknown) },
        }
    }
    working = await readImmutableLabels(input.sourceRootPath, input.labels)
  } catch {
    return { ok: false, error: { kind: "source_changed", source: "labels" } }
  }
  const prepared =
    input.labels.length === 0
      ? { ok: true as const, labels: [], failedFiles: [] }
      : await preparePatchedLabels(input)
  if (!prepared.ok) return prepared
  const replacements = new Map(prepared.labels.map((label) => [label.relativePath, label]))
  working = working.map((label) => replacements.get(label.relativePath) ?? label)
  if (working.reduce((size, label) => size + label.bytes.byteLength, 0) > maximumPreparedLabelBytes)
    return { ok: false, error: { kind: "prepared_size_exceeded" } }
  const invalidated = new Set([
    ...publication.excludedRelativePaths,
    ...(publication.invalidatedRelativePaths ?? []),
    ...prepared.failedFiles.map((item) => item.relativePath),
  ])
  const ready = new Set(
    previous?.day === day ? previous.ready.map((item) => item.relativePath) : [],
  )
  for (const path of invalidated) ready.delete(path)
  for (const label of prepared.labels)
    if (!invalidated.has(label.relativePath)) ready.add(label.relativePath)
  const workingByPath = new Map(working.map((label) => [label.relativePath, label]))
  const priorHashes = new Map(previous?.ready.map((item) => [item.relativePath, item.sha256]))
  // Carry only verified successes, not edited external bytes or disappearing labels.
  for (const path of ready) {
    const label = workingByPath.get(path)
    if (
      label === undefined ||
      (!replacements.has(path) && priorHashes.get(path) !== digest(label.bytes))
    )
      ready.delete(path)
  }
  const readyFiles = [...ready].sort((a, b) => a.localeCompare(b, "ko-KR"))
  const modifiedFiles = prepared.labels
    .filter((label) => !invalidated.has(label.relativePath))
    .map((label) => label.relativePath)
  try {
    if (
      (await exists(generation)) ||
      (await exists(temporary)) ||
      (await exists(`${generation}.json`))
    )
      return { ok: false, error: { kind: "recovery_failed", recoveryPath: generation } }
    await mkdir(temporary, { recursive: true })
    if ((await canonicalizePotentialPath(temporary)) !== temporary)
      return { ok: false, error: { kind: "invalid_output_path" } }
    for (const label of working)
      await writeDurable(join(temporary, ...label.relativePath.split("/")), label.bytes)
    if (!(await preparedDirectoryMatches(temporary, working)))
      throw new Error("Working copy verification failed")
    await rename(temporary, generation)
    const manifest: DailyManifest = {
      version: 1,
      workspaceId: publication.workspaceId,
      day,
      readyPath,
      ready: working
        .filter((label) => ready.has(label.relativePath))
        .map((label) => ({
          relativePath: label.relativePath,
          sha256: digest(label.bytes),
        })),
    }
    await writeDurable(`${generation}.json`, JSON.stringify(manifest))
    const scanned = await scanLabelFolder(generation)
    if (!scanned.ok) throw new Error("Working copy scan failed")
    const published = await writePatchedLabelDirectory({
      outputDirectory: outputRoot,
      archiveDirectory: archiveRoot,
      labels: scanned.labels,
      patches: [],
      sourceRootPath: generation,
      unchangedRelativePaths: readyFiles,
      publishEmpty: true,
      sessionId: input.sessionId,
      outputDate: input.outputDate,
      outputKind: "bulk",
      ...(input.beforeSourceVerification === undefined
        ? {}
        : { beforeSourceVerification: input.beforeSourceVerification }),
      ...(input.afterPublicationSwap === undefined
        ? {}
        : { afterPublicationSwap: input.afterPublicationSwap }),
      observeOutputPhase: async (event) => {
        await input.observeOutputPhase?.({ ...event, workingPath: generation, modifiedFiles })
      },
      verifyExternalSources: async () => {
        const verified = await verifySourceSnapshot(
          input.sourceRootPath,
          input.sourceSnapshot ?? { labels: input.labels },
        )
        if (!verified.ok) return verified
        return (await input.verifyExternalSources?.()) ?? { ok: true }
      },
    })
    if (!published.ok) return published
    return {
      ...published,
      workingPath: generation,
      readyFiles,
      modifiedFiles,
      editedCount: modifiedFiles.length,
      copiedCount: readyFiles.length - modifiedFiles.length,
      failedFiles: prepared.failedFiles,
    }
  } catch {
    return { ok: false, error: { kind: "output_failed" } }
  }
}
