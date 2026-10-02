import { createHash } from "node:crypto"
import { lstat, mkdir, mkdtemp, open, realpath, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import {
  maximumLabelFileBytes,
  maximumLabelFolderBytes,
  scanLabelFolder,
} from "./label-inventory.ts"
import {
  type CreateLabelSourceOverlayInput,
  type LabelSourceOverlay,
  type LabelSourceOverlayError,
  type LabelSourceOverlayResult,
  OVERLAY_SOURCE,
  type OverlayFileSelection,
  type OverlayReadHook,
  type OverlayVerificationResult,
} from "./label-source-overlay-contract.ts"
import {
  type OverlayCandidate,
  type ResolvedOverlaySources,
  resolveOverlaySources,
  rootIdentityMatches,
} from "./label-source-overlay-sources.ts"
import { pathIsWithin } from "./patched-label-path-safety.ts"
import { labelInventoriesMatch } from "./source-integrity.ts"

export type * from "./label-source-overlay-contract.ts"
export { OVERLAY_SOURCE } from "./label-source-overlay-contract.ts"

const STAGING_PREFIX = ".label-overlay-"

type StagedFiles =
  | { readonly files: readonly OverlayFileSelection[]; readonly ok: true }
  | { readonly error: LabelSourceOverlayError; readonly ok: false }

type StagingRootIdentity = {
  readonly canonicalPath: string
  readonly device: number
  readonly inode: number
}

async function captureStagingRootIdentity(stagingRootPath: string): Promise<StagingRootIdentity> {
  const metadata = await lstat(stagingRootPath)
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
    throw new Error("Staging root is not a regular directory")
  }
  return {
    canonicalPath: await realpath(stagingRootPath),
    device: metadata.dev,
    inode: metadata.ino,
  }
}

async function stagingRootMatches(
  stagingRootPath: string,
  expected: StagingRootIdentity,
): Promise<boolean> {
  try {
    const metadata = await lstat(stagingRootPath)
    return (
      metadata.isDirectory() &&
      !metadata.isSymbolicLink() &&
      metadata.dev === expected.device &&
      metadata.ino === expected.inode &&
      (await realpath(stagingRootPath)) === expected.canonicalPath
    )
  } catch {
    return false
  }
}

async function stagingDestinationParentMatches(
  stagingRootPath: string,
  expected: StagingRootIdentity,
  relativePath: string,
): Promise<boolean> {
  if (!(await stagingRootMatches(stagingRootPath, expected))) return false
  let currentPath = stagingRootPath
  try {
    for (const segment of relativePath.split("/").slice(0, -1)) {
      currentPath = join(currentPath, segment)
      const metadata = await lstat(currentPath)
      if (!metadata.isDirectory() || metadata.isSymbolicLink()) return false
      const canonicalPath = await realpath(currentPath)
      if (
        canonicalPath !== expected.canonicalPath &&
        !pathIsWithin(expected.canonicalPath, canonicalPath)
      ) {
        return false
      }
    }
    return true
  } catch {
    return false
  }
}

async function openedFileMatchesPath(
  destination: string,
  opened: { readonly dev: number; readonly ino: number },
): Promise<boolean> {
  try {
    const linked = await lstat(destination)
    return (
      linked.isFile() &&
      !linked.isSymbolicLink() &&
      linked.dev === opened.dev &&
      linked.ino === opened.ino
    )
  } catch {
    return false
  }
}

async function copyOverlayFiles(
  stagingRootPath: string,
  stagingRootIdentity: StagingRootIdentity,
  candidates: readonly OverlayCandidate[],
  beforeRead?: OverlayReadHook,
  beforeWrite?: OverlayReadHook,
): Promise<StagedFiles> {
  const files: OverlayFileSelection[] = []
  let stagedBytes = 0
  for (const candidate of candidates) {
    const source =
      candidate.currentLabel === null ? OVERLAY_SOURCE.original : OVERLAY_SOURCE.current
    const label = candidate.currentLabel ?? candidate.originalLabel
    if (label === null) throw new Error("Overlay candidate has no source label")
    const relativePath = candidate.relativePath
    const destination = join(stagingRootPath, ...relativePath.split("/"))
    if (destination === stagingRootPath || !pathIsWithin(stagingRootPath, destination)) {
      return { ok: false, error: { kind: "unsafe_source_path", relativePath, source } }
    }
    await beforeRead?.({ relativePath, source })
    if (!(await stagingRootMatches(stagingRootPath, stagingRootIdentity))) {
      throw new Error("Staging root changed before copy")
    }
    const read = await readRegularFileWithinLimit(label.absolutePath, maximumLabelFileBytes)
    if (
      !read.ok ||
      read.bytes.byteLength !== label.size ||
      createHash("sha256").update(read.bytes).digest("hex") !== label.sha256
    ) {
      return { ok: false, error: { kind: "source_changed", relativePath, source } }
    }
    if (read.bytes.byteLength > maximumLabelFolderBytes - stagedBytes) {
      return { ok: false, error: { kind: "overlay_too_large" } }
    }
    stagedBytes += read.bytes.byteLength
    await mkdir(dirname(destination), { recursive: true })
    if (
      !(await stagingDestinationParentMatches(stagingRootPath, stagingRootIdentity, relativePath))
    ) {
      throw new Error("Staging destination changed during copy")
    }
    await beforeWrite?.({ relativePath, source })
    const destinationHandle = await open(destination, "wx", 0o600)
    const opened = await destinationHandle.stat()
    try {
      if (
        !(await stagingDestinationParentMatches(
          stagingRootPath,
          stagingRootIdentity,
          relativePath,
        )) ||
        !(await openedFileMatchesPath(destination, opened))
      ) {
        if (await openedFileMatchesPath(destination, opened)) {
          await rm(destination, { force: true })
        }
        throw new Error("Staging destination changed before write")
      }
      await destinationHandle.writeFile(read.bytes)
      await destinationHandle.sync()
    } finally {
      await destinationHandle.close()
    }
    if (
      !(await stagingDestinationParentMatches(
        stagingRootPath,
        stagingRootIdentity,
        relativePath,
      )) ||
      !(await openedFileMatchesPath(destination, opened))
    ) {
      throw new Error("Staging destination changed after copy")
    }
    files.push({
      currentSha256: candidate.currentLabel?.sha256 ?? null,
      originalSha256: candidate.originalLabel?.sha256 ?? null,
      relativePath,
      selectedSha256: label.sha256,
      selectedSize: label.size,
      selectedSource: source,
    })
  }
  if (!(await stagingRootMatches(stagingRootPath, stagingRootIdentity))) {
    throw new Error("Staging root changed before publication")
  }
  return { files, ok: true }
}

function buildOverlay(
  input: CreateLabelSourceOverlayInput,
  sources: ResolvedOverlaySources,
  staged: { readonly files: readonly OverlayFileSelection[]; readonly stagingRootPath: string },
): LabelSourceOverlay {
  const currentRoot = input.current ?? null
  return {
    cleanup: async () => {
      await rm(staged.stagingRootPath, { force: true, recursive: true })
    },
    manifest: {
      files: staged.files,
      omittedOriginalPaths: sources.omittedOriginalPaths,
      rootIdentities: {
        current: currentRoot?.rootIdentity ?? null,
        original: input.original.rootIdentity,
      },
      sourceSnapshots: {
        current: currentRoot === null ? null : { labels: sources.currentLabels },
        original: { labels: sources.originalLabels },
      },
    },
    resolveRootIdentity: input.resolveRootIdentity,
    sources: { current: currentRoot, original: input.original },
    stagingRootPath: staged.stagingRootPath,
  }
}

export async function createLabelSourceOverlay(
  input: CreateLabelSourceOverlayInput,
): Promise<LabelSourceOverlayResult> {
  const resolved = await resolveOverlaySources(input)
  if (!resolved.ok) {
    return resolved
  }
  let stagingRootPath: string
  try {
    stagingRootPath = await mkdtemp(join(input.stagingParentPath, STAGING_PREFIX))
  } catch (error) {
    if (error instanceof Error) {
      return { ok: false, error: { kind: "staging_failed" } }
    }
    throw error
  }
  try {
    const stagingRootIdentity = await captureStagingRootIdentity(stagingRootPath)
    const staged = await copyOverlayFiles(
      stagingRootPath,
      stagingRootIdentity,
      resolved.sources.candidates,
      input.beforeRead,
      input.beforeWrite,
    )
    if (!staged.ok) {
      await rm(stagingRootPath, { force: true, recursive: true })
      return staged
    }
    return {
      ok: true,
      overlay: buildOverlay(input, resolved.sources, { files: staged.files, stagingRootPath }),
    }
  } catch (error) {
    await rm(stagingRootPath, { force: true, recursive: true })
    if (error instanceof Error) {
      return { ok: false, error: { kind: "staging_failed" } }
    }
    throw error
  }
}

export async function verifyOverlaySources(
  overlay: LabelSourceOverlay,
  options?: { readonly beforeVerify?: () => Promise<void> },
): Promise<OverlayVerificationResult> {
  await options?.beforeVerify?.()
  const currentRoot = overlay.sources.current
  const currentSnapshot = overlay.manifest.sourceSnapshots.current
  const verifiable = [
    {
      root: overlay.sources.original,
      snapshot: overlay.manifest.sourceSnapshots.original,
      source: OVERLAY_SOURCE.original,
    },
    ...(currentRoot === null || currentSnapshot === null
      ? []
      : [{ root: currentRoot, snapshot: currentSnapshot, source: OVERLAY_SOURCE.current }]),
  ]
  for (const entry of verifiable) {
    if (!(await rootIdentityMatches(entry.root, overlay.resolveRootIdentity))) {
      return { ok: false, error: { kind: "root_identity_mismatch", source: entry.source } }
    }
    const rescan = await scanLabelFolder(entry.root.rootPath)
    if (!rescan.ok || !labelInventoriesMatch(entry.snapshot.labels, rescan.labels)) {
      return { ok: false, error: { kind: "source_changed", source: entry.source } }
    }
  }
  return { ok: true }
}
