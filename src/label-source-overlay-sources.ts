import { z } from "zod"
import { type LabelFile, scanLabelFolder } from "./label-inventory.ts"
import {
  type CreateLabelSourceOverlayInput,
  type LabelSourceOverlayError,
  OVERLAY_SOURCE,
  type OverlaySource,
  type OverlaySourceRoot,
  type RootIdentityResolver,
} from "./label-source-overlay-contract.ts"
import {
  canonicalizePotentialPath,
  pathIsWithin,
  pathsOverlap,
} from "./patched-label-path-safety.ts"

const PathSchema = z.string().trim().min(1)

export type OverlayCandidate =
  | {
      readonly currentLabel: LabelFile | null
      readonly originalLabel: LabelFile
      readonly relativePath: string
    }
  | {
      readonly currentLabel: LabelFile
      readonly originalLabel: null
      readonly relativePath: string
    }

export type ResolvedOverlaySources = {
  readonly candidates: readonly OverlayCandidate[]
  readonly omittedOriginalPaths: readonly string[]
  readonly currentLabels: readonly LabelFile[]
  readonly originalLabels: readonly LabelFile[]
}

export type OverlaySourceResolution =
  | { readonly ok: true; readonly sources: ResolvedOverlaySources }
  | { readonly error: LabelSourceOverlayError; readonly ok: false }

export async function rootIdentityMatches(
  root: OverlaySourceRoot,
  resolveRootIdentity: RootIdentityResolver,
): Promise<boolean> {
  try {
    return (await resolveRootIdentity(root.rootPath)) === root.rootIdentity
  } catch (error) {
    if (error instanceof Error) {
      return false
    }
    throw error
  }
}

function sourceRootPaths(input: CreateLabelSourceOverlayInput): readonly string[] {
  return input.current === undefined
    ? [input.original.rootPath]
    : [input.original.rootPath, input.current.rootPath]
}

async function findTopologyError(
  input: CreateLabelSourceOverlayInput,
): Promise<LabelSourceOverlayError | null> {
  const roots = [...sourceRootPaths(input), input.stagingParentPath, ...input.outputRootPaths]
  if (!roots.every((path) => PathSchema.safeParse(path).success)) {
    return { kind: "invalid_path" }
  }
  try {
    const stagingParent = await canonicalizePotentialPath(input.stagingParentPath)
    const original = await canonicalizePotentialPath(input.original.rootPath)
    const current =
      input.current === undefined ? null : await canonicalizePotentialPath(input.current.rootPath)
    const sources = current === null ? [original] : [original, current]
    const outputs = await Promise.all(
      input.outputRootPaths.map((path) => canonicalizePotentialPath(path)),
    )
    if ([...sources, ...outputs].some((path) => pathsOverlap(path, stagingParent))) {
      return { kind: "unsafe_staging_parent" }
    }
    const sourcesOverlapEachOther = current !== null && pathsOverlap(original, current)
    const unsafeOutputOverlap = outputs.some((output) => {
      if (pathsOverlap(output, original)) return true
      if (current === null || !pathsOverlap(output, current)) return false
      return !(
        input.allowCurrentInsideOutputRoot === true &&
        output !== current &&
        pathIsWithin(output, current)
      )
    })
    if (sourcesOverlapEachOther || unsafeOutputOverlap) {
      return { kind: "unsafe_output_root" }
    }
    return null
  } catch (error) {
    if (error instanceof Error) {
      return { kind: "invalid_path" }
    }
    throw error
  }
}

async function scanOverlayRoot(
  root: OverlaySourceRoot,
  source: OverlaySource,
  resolveRootIdentity: RootIdentityResolver,
): Promise<
  | { readonly labels: readonly LabelFile[]; readonly ok: true }
  | { readonly error: LabelSourceOverlayError; readonly ok: false }
> {
  if (!(await rootIdentityMatches(root, resolveRootIdentity))) {
    return { ok: false, error: { kind: "root_identity_mismatch", source } }
  }
  const scan = await scanLabelFolder(root.rootPath)
  return scan.ok
    ? { labels: scan.labels, ok: true }
    : { ok: false, error: { cause: scan.error, kind: "source_scan_failed", source } }
}

const byKoreanPath = (left: string, right: string) => left.localeCompare(right, "ko-KR")

function selectOverlayCandidates(
  originalLabels: readonly LabelFile[],
  currentLabels: readonly LabelFile[],
  authoritativeCurrent: boolean,
):
  | {
      readonly candidates: readonly OverlayCandidate[]
      readonly omittedOriginalPaths: readonly string[]
      readonly ok: true
    }
  | { readonly error: LabelSourceOverlayError; readonly ok: false } {
  const originalByPath = new Map(originalLabels.map((label) => [label.relativePath, label]))
  const currentByPath = new Map(currentLabels.map((label) => [label.relativePath, label]))
  const currentOnlyLabels = currentLabels.filter((label) => !originalByPath.has(label.relativePath))
  const currentOnlyPath = currentOnlyLabels
    .map((label) => label.relativePath)
    .sort(byKoreanPath)
    .at(0)
  if (currentOnlyPath !== undefined && !authoritativeCurrent) {
    return { ok: false, error: { kind: "current_only_file", relativePath: currentOnlyPath } }
  }
  const retainedOriginals = authoritativeCurrent
    ? originalLabels.filter((label) => currentByPath.has(label.relativePath))
    : originalLabels
  const candidates: OverlayCandidate[] = [
    ...retainedOriginals.map((originalLabel) => ({
      currentLabel: currentByPath.get(originalLabel.relativePath) ?? null,
      originalLabel,
      relativePath: originalLabel.relativePath,
    })),
    ...currentOnlyLabels.map((currentLabel) => ({
      currentLabel,
      originalLabel: null,
      relativePath: currentLabel.relativePath,
    })),
  ].sort((left, right) => byKoreanPath(left.relativePath, right.relativePath))
  const omittedOriginalPaths = authoritativeCurrent
    ? originalLabels
        .filter((label) => !currentByPath.has(label.relativePath))
        .map((label) => label.relativePath)
        .sort(byKoreanPath)
    : []
  return { candidates, omittedOriginalPaths, ok: true }
}

export async function resolveOverlaySources(
  input: CreateLabelSourceOverlayInput,
): Promise<OverlaySourceResolution> {
  const topologyError = await findTopologyError(input)
  if (topologyError !== null) {
    return { ok: false, error: topologyError }
  }
  const original = await scanOverlayRoot(
    input.original,
    OVERLAY_SOURCE.original,
    input.resolveRootIdentity,
  )
  if (!original.ok) {
    return original
  }
  let currentLabels: readonly LabelFile[] = []
  if (input.current !== undefined) {
    const current = await scanOverlayRoot(
      input.current,
      OVERLAY_SOURCE.current,
      input.resolveRootIdentity,
    )
    if (!current.ok) {
      return current
    }
    currentLabels = current.labels
  }
  const selection = selectOverlayCandidates(
    original.labels,
    currentLabels,
    input.current !== undefined && input.currentMembership === "authoritative",
  )
  if (!selection.ok) {
    return selection
  }
  return {
    ok: true,
    sources: {
      candidates: selection.candidates,
      omittedOriginalPaths: selection.omittedOriginalPaths,
      currentLabels,
      originalLabels: original.labels,
    },
  }
}
