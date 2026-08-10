import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { isAbsolute, resolve } from "node:path"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelPatch } from "./label-patch.ts"
import { editLafxCopy, editLafxDates } from "./lafx-copy-editor.ts"

export type PatchedLabelEditFailureReason =
  | "editable_fields_not_unique"
  | "invalid_history_number"
  | "invalid_source"
  | "post_edit_validation_failed"
  | "value_too_long"

export type PatchedLabelFileFailure = {
  readonly reason: PatchedLabelEditFailureReason
  readonly relativePath: string
}

export type PatchedLabelPreparationError =
  | { readonly kind: "no_labels" }
  | { readonly kind: "duplicate_label_path"; readonly relativePath: string }
  | { readonly kind: "duplicate_patch_path"; readonly relativePath: string }
  | { readonly kind: "unknown_patch_path"; readonly relativePath: string }
  | { readonly kind: "patch_mismatch"; readonly relativePath: string }
  | { readonly kind: "unsafe_label_path"; readonly relativePath: string }
  | { readonly kind: "source_changed"; readonly relativePath: string }

export type PreparedPatchedLabel = {
  readonly bytes: Buffer
  readonly relativePath: string
}

type PreparePatchedLabelsInput = {
  readonly labels: readonly LabelFile[]
  readonly patches: readonly LabelPatch[]
  readonly sourceRootPath: string
}

export type PatchedLabelPreparationResult =
  | {
      readonly failedFiles: readonly PatchedLabelFileFailure[]
      readonly labels: readonly PreparedPatchedLabel[]
      readonly ok: true
    }
  | { readonly error: PatchedLabelPreparationError; readonly ok: false }

function safeSourcePath(
  sourceRootPath: string,
  label: LabelFile,
): { readonly ok: true; readonly path: string } | { readonly ok: false } {
  const segments = label.relativePath.split(/[\\/]/u)
  if (
    label.relativePath.length === 0 ||
    isAbsolute(label.relativePath) ||
    segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")
  ) {
    return { ok: false }
  }
  const expectedPath = resolve(sourceRootPath, ...segments)
  return resolve(label.absolutePath) === expectedPath
    ? { ok: true, path: expectedPath }
    : { ok: false }
}

export async function preparePatchedLabels(
  input: PreparePatchedLabelsInput,
): Promise<PatchedLabelPreparationResult> {
  if (input.labels.length === 0) {
    return { ok: false, error: { kind: "no_labels" } }
  }
  const labelsByPath = new Map<string, LabelFile>()
  for (const label of input.labels) {
    if (labelsByPath.has(label.relativePath)) {
      return {
        ok: false,
        error: { kind: "duplicate_label_path", relativePath: label.relativePath },
      }
    }
    labelsByPath.set(label.relativePath, label)
  }
  const patchesByPath = new Map<string, LabelPatch>()
  for (const patch of input.patches) {
    const relativePath = patch.label.relativePath
    if (patchesByPath.has(relativePath)) {
      return { ok: false, error: { kind: "duplicate_patch_path", relativePath } }
    }
    const label = labelsByPath.get(relativePath)
    if (label === undefined) {
      return { ok: false, error: { kind: "unknown_patch_path", relativePath } }
    }
    if (label.absolutePath !== patch.label.absolutePath || label.sha256 !== patch.label.sha256) {
      return { ok: false, error: { kind: "patch_mismatch", relativePath } }
    }
    patchesByPath.set(relativePath, patch)
  }

  const sources = new Map<string, Buffer>()
  for (const label of input.labels) {
    const sourcePath = safeSourcePath(input.sourceRootPath, label)
    if (!sourcePath.ok) {
      return { ok: false, error: { kind: "unsafe_label_path", relativePath: label.relativePath } }
    }
    let source: Buffer
    try {
      source = await readFile(sourcePath.path)
    } catch (error) {
      if (error instanceof Error) {
        return { ok: false, error: { kind: "source_changed", relativePath: label.relativePath } }
      }
      throw error
    }
    const sha256 = createHash("sha256").update(source).digest("hex")
    if (source.byteLength !== label.size || sha256 !== label.sha256) {
      return { ok: false, error: { kind: "source_changed", relativePath: label.relativePath } }
    }
    sources.set(label.relativePath, source)
  }

  const failedFiles: PatchedLabelFileFailure[] = []
  const prepared: PreparedPatchedLabel[] = []
  for (const [relativePath, patch] of [...patchesByPath.entries()].toSorted(([left], [right]) =>
    left.localeCompare(right, "ko-KR"),
  )) {
    const source = sources.get(relativePath)
    if (source === undefined) {
      return { ok: false, error: { kind: "source_changed", relativePath } }
    }
    const edit =
      patch.values.kind === "dates"
        ? editLafxDates(source, patch.values)
        : editLafxCopy(source, patch.values)
    if (!edit.ok) {
      failedFiles.push({ reason: edit.reason, relativePath })
      continue
    }
    prepared.push({ bytes: edit.bytes, relativePath })
  }
  return { failedFiles, labels: prepared, ok: true }
}
