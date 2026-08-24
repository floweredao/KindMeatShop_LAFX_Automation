import { createHash } from "node:crypto"
import { isAbsolute, resolve } from "node:path"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import { type LabelFile, maximumLabelFileBytes } from "./label-inventory.ts"
import type { LabelPatch } from "./label-patch.ts"
import { auditLafxBytes, type LafxByteAuditManifest } from "./lafx-byte-audit.ts"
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
  | { readonly kind: "prepared_size_exceeded" }
  | { readonly kind: "unknown_patch_path"; readonly relativePath: string }
  | { readonly kind: "patch_mismatch"; readonly relativePath: string }
  | { readonly kind: "unsafe_label_path"; readonly relativePath: string }
  | { readonly kind: "source_changed"; readonly relativePath: string }

export type PreparedPatchedLabel = {
  readonly byteAudit: LafxByteAuditManifest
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

export const maximumPreparedLabelBytes = 256 * 1024 * 1024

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

  const failedFiles: PatchedLabelFileFailure[] = []
  const prepared: PreparedPatchedLabel[] = []
  let preparedBytes = 0
  for (const label of input.labels) {
    const patch = patchesByPath.get(label.relativePath)
    if (patch === undefined) continue
    if (label.size > maximumPreparedLabelBytes - preparedBytes) {
      return { ok: false, error: { kind: "prepared_size_exceeded" } }
    }
    const sourcePath = safeSourcePath(input.sourceRootPath, label)
    if (!sourcePath.ok) {
      return { ok: false, error: { kind: "unsafe_label_path", relativePath: label.relativePath } }
    }
    const sourceRead = await readRegularFileWithinLimit(sourcePath.path, maximumLabelFileBytes)
    if (!sourceRead.ok) {
      return { ok: false, error: { kind: "source_changed", relativePath: label.relativePath } }
    }
    const source = sourceRead.bytes
    const sha256 = createHash("sha256").update(source).digest("hex")
    if (source.byteLength !== label.size || sha256 !== label.sha256) {
      return { ok: false, error: { kind: "source_changed", relativePath: label.relativePath } }
    }
    const edit =
      patch.values.kind === "dates"
        ? editLafxDates(source, patch.values)
        : editLafxCopy(source, patch.values)
    if (!edit.ok) {
      failedFiles.push({ reason: edit.reason, relativePath: label.relativePath })
      continue
    }
    let byteAudit: LafxByteAuditManifest
    try {
      byteAudit = auditLafxBytes(source, edit.bytes)
    } catch (error) {
      if (!(error instanceof Error)) {
        throw error
      }
      failedFiles.push({
        reason: "post_edit_validation_failed",
        relativePath: label.relativePath,
      })
      continue
    }
    const patchesStayWithinEdits = byteAudit.patches.every(
      (auditPatch) =>
        auditPatch.field === "content" &&
        edit.edits.some(
          (editSpan) =>
            auditPatch.source.start === editSpan.sourceStart &&
            auditPatch.source.end === editSpan.sourceEnd &&
            auditPatch.candidate.start === editSpan.outputStart &&
            auditPatch.candidate.end === editSpan.outputEnd,
        ),
    )
    if (!patchesStayWithinEdits) {
      failedFiles.push({
        reason: "post_edit_validation_failed",
        relativePath: label.relativePath,
      })
      continue
    }
    prepared.push({ byteAudit, bytes: edit.bytes, relativePath: label.relativePath })
    preparedBytes += edit.bytes.byteLength
  }
  prepared.sort((left, right) => left.relativePath.localeCompare(right.relativePath, "ko-KR"))
  failedFiles.sort((left, right) => left.relativePath.localeCompare(right.relativePath, "ko-KR"))
  return { failedFiles, labels: prepared, ok: true }
}
