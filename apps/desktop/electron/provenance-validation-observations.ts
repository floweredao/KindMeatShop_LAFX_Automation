import { createHash } from "node:crypto"
import { lstat, realpath } from "node:fs/promises"
import { readRegularFileWithinLimit } from "../../../src/bounded-file-read.ts"
import { type LabelFile, maximumLabelFileBytes } from "../../../src/label-inventory.ts"
import type { LabelSourceOverlayError } from "../../../src/label-source-overlay-contract.ts"
import { labelFolderSpecies } from "../../../src/label-species.ts"
import { auditLafxBytes } from "../../../src/lafx-byte-audit.ts"
import {
  type LafxDateFields,
  type LafxEditableFields,
  locateLafxDateFields,
  locateLafxEditableFields,
  locateLafxHistoryNumber,
} from "../../../src/lafx-editable-fields.ts"
import {
  inventoryProductIdentityKey,
  productMappingLabelKey,
} from "../../../src/product-mapping.ts"
import type { StandardLabelMatches } from "../../../src/validation-data.ts"

export type ByteAuditVerdict = "editable_fields_only" | "unchanged" | "unsafe"

export type ProvenanceSafetyIssue = {
  readonly changeKind:
    | "content_outside_editable_fields"
    | "image_changed"
    | "layout_or_style_changed"
    | "protected_data_changed"
    | "structure_changed"
  readonly relativePath: string
}

export type ProvenanceBlockedReason =
  | "label_species_conflict"
  | "excluded_label_not_in_folder"
  | "individual_label_not_in_folder"
  | "label_inventory_changed"
  | "adoption_scope_changed"
  | "ambiguous_slaughter_dates"
  | "ambiguous_product_identity"
  | "inconsistent_byte_audit"
  | "inventory_unreadable"
  | "label_folder_failed"
  | "membership_mismatch"
  | "missing_history_number"
  | "missing_product_identity"
  | "partial_observation"
  | "provider_invalid"
  | "provider_unavailable"
  | "source_race"
  | "staging_failed"
  | "unsafe_byte_scope"
  | "wrong_root"

export type XlsxSelection =
  | { readonly kind: "none" }
  | {
      readonly kind: "candidates"
      readonly historyNumbers: readonly string[]
      readonly productMappingKey: string
    }
  | {
      readonly historyNumber: string
      readonly kind: "selected"
      readonly productMappingKey: string
    }

export type LabelObservation = {
  readonly byteAudit: ByteAuditVerdict
  readonly byteLength: number
  readonly contentSha256: string
  readonly historyNumber: string | null
  readonly labelKey: string
  readonly productMappingKey: string
  readonly relativePath: string
  readonly safetyIssue: ProvenanceSafetyIssue | null
  readonly structuralFingerprint: string | null
}

export type LabelObservationInput = {
  readonly label: LabelFile
  readonly originalBytes: Buffer
  readonly selectedBytes: Buffer
  readonly xlsx: XlsxSelection
}

/** Opaque root identity: canonical path plus device/inode, deliberately without mtime. */
export async function resolveRootIdentity(rootPath: string): Promise<string> {
  const canonical = await realpath(rootPath)
  const entry = await lstat(canonical)
  return `path:${canonical}|dev:${entry.dev}|ino:${entry.ino}`
}

export function workspaceIdFor(canonicalOriginalRoot: string): string {
  return createHash("sha256").update(canonicalOriginalRoot).digest("hex").slice(0, 32)
}

export function labelKeyFor(relativePath: string): string {
  return createHash("sha256").update(relativePath).digest("hex").slice(0, 32)
}

export async function readLabelBytes(absolutePath: string): Promise<Buffer | null> {
  const source = await readRegularFileWithinLimit(absolutePath, maximumLabelFileBytes)
  return source.ok ? source.bytes : null
}

function editableContentRanges(fields: LafxDateFields | LafxEditableFields): ReadonlySet<string> {
  return new Set(
    [
      fields.manufacturingDate,
      fields.practicalExpiry,
      ...("historyNumber" in fields ? [fields.historyNumber] : []),
    ].map((entity) => `${entity.content.offset}:${entity.content.endOffset}`),
  )
}

/**
 * Classifies a current label against its immutable original. `auditLafxBytes`
 * already rejects structural drift, heading, layout and JPEG edits by throwing,
 * so a thrown audit is the unsafe verdict rather than an unexpected fault. A
 * surviving audit only counts as editable when every patch lands inside the
 * uniquely located date records and the history-number record when one exists.
 */
export function classifyByteAudit(original: Buffer, candidate: Buffer): ByteAuditVerdict {
  return inspectByteAudit(original, candidate).verdict
}

function inspectByteAudit(
  original: Buffer,
  candidate: Buffer,
):
  | { readonly verdict: Exclude<ByteAuditVerdict, "unsafe"> }
  | {
      readonly changeKind: ProvenanceSafetyIssue["changeKind"]
      readonly verdict: "unsafe"
    } {
  if (original.equals(candidate)) {
    return { verdict: "unchanged" }
  }
  const originalEditableFields = locateLafxEditableFields(original)
  const candidateEditableFields = locateLafxEditableFields(candidate)
  const originalFields = originalEditableFields ?? locateLafxDateFields(original)
  const candidateFields = candidateEditableFields ?? locateLafxDateFields(candidate)
  if (
    originalFields === null ||
    candidateFields === null ||
    (originalEditableFields === null) !== (candidateEditableFields === null)
  ) {
    return { changeKind: "structure_changed", verdict: "unsafe" }
  }
  const allowed = editableContentRanges(originalFields)
  try {
    const manifest = auditLafxBytes(original, candidate)
    if (
      manifest.patches.every(
        (patch) =>
          patch.field === "content" && allowed.has(`${patch.source.start}:${patch.source.end}`),
      )
    ) {
      return { verdict: "editable_fields_only" }
    }
    return {
      changeKind: manifest.patches.every((patch) => patch.field === "content")
        ? "content_outside_editable_fields"
        : "layout_or_style_changed",
      verdict: "unsafe",
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : ""
    const changeKind: ProvenanceSafetyIssue["changeKind"] =
      message === "jpegChanged"
        ? "image_changed"
        : message === "untouchedGapChanged"
          ? "protected_data_changed"
          : "structure_changed"
    return { changeKind, verdict: "unsafe" }
  }
}

/** Structural identity of a label: entity layout, JPEG payloads and untouched gaps. */
export function structuralFingerprintOf(original: Buffer): string | null {
  try {
    const manifest = auditLafxBytes(original, original)
    const digest = createHash("sha256")
    digest.update(manifest.entityNames.join(" "))
    digest.update(`|jpeg:${manifest.jpegSha256.join(",")}`)
    for (const gap of manifest.gaps) {
      digest.update(`|gap:${gap.source.start}-${gap.source.end}:${gap.sha256}`)
    }
    return `entities:${manifest.entityNames.length}|gaps:${manifest.gaps.length}|${digest
      .digest("hex")
      .slice(0, 32)}`
  } catch {
    return null
  }
}

function labelIdentityKey(label: LabelFile): string {
  const species = labelFolderSpecies(label)
  return `label:${productMappingLabelKey({
    partName: label.partName,
    species: species === "conflict" ? "unknown" : species,
  })}`
}

export function xlsxSelectionFor(
  matching: StandardLabelMatches,
  relativePath: string,
): XlsxSelection {
  const matches = matching.matches.filter((item) => item.label.relativePath === relativePath)
  const keys = new Set(matches.map((match) => inventoryProductIdentityKey(match.inventory)))
  const productMappingKey = [...keys][0]
  if (productMappingKey === undefined) return { kind: "none" }
  if (keys.size !== 1) throw new Error("Unresolved product identities reached provenance")
  const historyNumbers = [
    ...new Set(matches.map((match) => String(match.inventory.historyNumber))),
  ].sort()
  const historyNumber = historyNumbers[0]
  return historyNumbers.length === 1 && historyNumber !== undefined
    ? { kind: "selected", historyNumber, productMappingKey }
    : { kind: "candidates", historyNumbers, productMappingKey }
}

export function observeLabel(input: LabelObservationInput): LabelObservation {
  const historyNumber = locateLafxHistoryNumber(input.selectedBytes)
  const byteAudit = inspectByteAudit(input.originalBytes, input.selectedBytes)
  return {
    byteAudit: byteAudit.verdict,
    byteLength: input.selectedBytes.byteLength,
    contentSha256: createHash("sha256").update(input.selectedBytes).digest("hex"),
    historyNumber: historyNumber === null ? null : String(historyNumber),
    labelKey: labelKeyFor(input.label.relativePath),
    productMappingKey:
      input.xlsx.kind !== "none" ? input.xlsx.productMappingKey : labelIdentityKey(input.label),
    relativePath: input.label.relativePath,
    safetyIssue:
      byteAudit.verdict === "unsafe"
        ? { changeKind: byteAudit.changeKind, relativePath: input.label.relativePath }
        : null,
    structuralFingerprint: structuralFingerprintOf(input.originalBytes),
  }
}

export function overlayBlockReason(error: LabelSourceOverlayError): ProvenanceBlockedReason {
  switch (error.kind) {
    case "current_only_file":
      return "membership_mismatch"
    case "source_changed":
      return "source_race"
    case "root_identity_mismatch":
      return "wrong_root"
    case "source_scan_failed":
      return error.source === "current" ? "wrong_root" : "label_folder_failed"
    case "invalid_path":
    case "overlay_too_large":
    case "staging_failed":
    case "unsafe_output_root":
    case "unsafe_source_path":
    case "unsafe_staging_parent":
      return "staging_failed"
    default: {
      const unreachable: never = error
      return unreachable
    }
  }
}
