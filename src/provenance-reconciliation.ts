import { z } from "zod"
import { parseHistoryNumber } from "./inventory-table.ts"

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/u)
const HistoryNumberSchema = z
  .string()
  .refine((value) => parseHistoryNumber(value) !== null, "Invalid history number")
const ProductMappingKeySchema = z.string().trim().min(1).max(600)
const ObservationSchema = z.strictObject({
  contentSha256: Sha256Schema,
  historyNumber: HistoryNumberSchema.nullable(),
  productMappingKey: ProductMappingKeySchema.nullable(),
  relativePath: z.string().trim().min(1).max(1024),
  role: z.literal("field_current"),
  structuralFingerprint: z.string().trim().min(1).max(600),
})
const ActiveAdoptionSchema = z.strictObject({
  adoptedHistoryNumber: HistoryNumberSchema,
  fieldSha256: Sha256Schema,
  productMappingKey: ProductMappingKeySchema,
  resolvedXlsxHistoryNumber: HistoryNumberSchema.nullable(),
  status: z.literal("active"),
  structuralFingerprint: z.string().trim().min(1).max(600),
})
const XlsxSelectionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({
    historyNumber: HistoryNumberSchema,
    kind: z.literal("selected"),
    productMappingKey: ProductMappingKeySchema,
  }),
])
const ReconciliationInputSchema = z.strictObject({
  activeAdoption: ActiveAdoptionSchema.nullable(),
  appCorrection: z.strictObject({ historyNumber: HistoryNumberSchema }).nullable(),
  baseline: ObservationSchema.nullable(),
  byteAudit: z.enum(["editable_fields_only", "unchanged", "unsafe"]),
  current: ObservationSchema,
  productIdentity: z.enum(["ambiguous", "missing", "unambiguous"]),
  providerVerification: z.enum(["invalid", "unavailable", "verified"]),
  sourceConsistency: z.enum(["membership_mismatch", "partial", "race", "stable"]),
  workspace: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("wrong_root") }),
    z.strictObject({
      kind: z.literal("trusted"),
      rootIdentity: z.string().trim().min(1).max(600),
      workspaceId: z.string().trim().min(1).max(200),
    }),
  ]),
  xlsx: XlsxSelectionSchema,
})

export type ProvenanceReconciliationInput = z.input<typeof ReconciliationInputSchema>
type BlockedReason =
  | "ambiguous_product_identity"
  | "inconsistent_byte_audit"
  | "membership_mismatch"
  | "missing_history_number"
  | "missing_product_identity"
  | "partial_observation"
  | "provider_invalid"
  | "provider_unavailable"
  | "source_race"
  | "unsafe_byte_scope"
  | "wrong_root"
type ReconciliationResult =
  | {
      readonly baselineContentSha256: string | null
      readonly currentContentSha256: string
      readonly kind: "blocked"
      readonly reason: BlockedReason
    }
  | {
      readonly baselineContentSha256: string | null
      readonly candidateHistories: {
        readonly current: string | null
        readonly xlsx: string | null
      }
      readonly currentContentSha256: string
      readonly kind: "review_required"
      readonly productMappingKey: string
      readonly reason: "adoption_scope_changed" | "novel_external_conflict" | "xlsx_mapping_changed"
      readonly transition: "review_required"
    }
  | {
      readonly baselineContentSha256: string | null
      readonly currentContentSha256: string
      readonly effectiveHistoryNumber: string
      readonly effectiveSource:
        | "active_adoption"
        | "app_recorded"
        | "embedded"
        | "external_edit"
        | "xlsx"
      readonly kind: "resolved"
      readonly transition: "absorb" | "create" | "none" | "supersede"
    }

function blocked(
  input: z.output<typeof ReconciliationInputSchema>,
  reason: BlockedReason,
): ReconciliationResult {
  return {
    baselineContentSha256: input.baseline?.contentSha256 ?? null,
    currentContentSha256: input.current.contentSha256,
    kind: "blocked",
    reason,
  }
}

function resolved(
  input: z.output<typeof ReconciliationInputSchema>,
  historyNumber: string,
  source: Extract<ReconciliationResult, { readonly kind: "resolved" }>["effectiveSource"],
  transition: Extract<ReconciliationResult, { readonly kind: "resolved" }>["transition"],
): ReconciliationResult {
  return {
    baselineContentSha256: input.baseline?.contentSha256 ?? null,
    currentContentSha256: input.current.contentSha256,
    effectiveHistoryNumber: historyNumber,
    effectiveSource: source,
    kind: "resolved",
    transition,
  }
}

function review(
  input: z.output<typeof ReconciliationInputSchema>,
  reason: Extract<ReconciliationResult, { readonly kind: "review_required" }>["reason"],
): ReconciliationResult {
  return {
    baselineContentSha256: input.baseline?.contentSha256 ?? null,
    candidateHistories: {
      current: input.current.historyNumber,
      xlsx: input.xlsx.kind === "selected" ? input.xlsx.historyNumber : null,
    },
    currentContentSha256: input.current.contentSha256,
    kind: "review_required",
    productMappingKey:
      input.current.productMappingKey ??
      (input.xlsx.kind === "selected" ? input.xlsx.productMappingKey : ""),
    reason,
    transition: "review_required",
  }
}

export function reconcileProvenance(input: ProvenanceReconciliationInput): ReconciliationResult {
  const facts = ReconciliationInputSchema.parse(input)
  if (facts.workspace.kind === "wrong_root") return blocked(facts, "wrong_root")
  if (facts.sourceConsistency === "partial") return blocked(facts, "partial_observation")
  if (facts.sourceConsistency === "membership_mismatch")
    return blocked(facts, "membership_mismatch")
  if (facts.sourceConsistency === "race") return blocked(facts, "source_race")
  if (facts.byteAudit === "unsafe") return blocked(facts, "unsafe_byte_scope")
  if (facts.productIdentity === "ambiguous") return blocked(facts, "ambiguous_product_identity")
  if (facts.productIdentity === "missing") return blocked(facts, "missing_product_identity")
  if (facts.providerVerification === "unavailable") return blocked(facts, "provider_unavailable")
  if (facts.providerVerification === "invalid") return blocked(facts, "provider_invalid")
  if (
    facts.baseline !== null &&
    facts.byteAudit === "unchanged" &&
    facts.baseline.contentSha256 !== facts.current.contentSha256
  ) {
    return blocked(facts, "inconsistent_byte_audit")
  }

  if (facts.appCorrection !== null) {
    return resolved(
      facts,
      facts.appCorrection.historyNumber,
      "app_recorded",
      facts.activeAdoption === null ? "create" : "supersede",
    )
  }

  if (facts.activeAdoption !== null) {
    const adoption = facts.activeAdoption
    if (
      adoption.structuralFingerprint !== facts.current.structuralFingerprint ||
      adoption.productMappingKey !== facts.current.productMappingKey
    ) {
      return review(facts, "adoption_scope_changed")
    }
    if (
      facts.xlsx.kind === "selected" &&
      facts.current.historyNumber === facts.xlsx.historyNumber
    ) {
      return resolved(facts, facts.xlsx.historyNumber, "xlsx", "absorb")
    }
    if (
      facts.xlsx.kind === "selected" &&
      facts.xlsx.historyNumber !== adoption.adoptedHistoryNumber &&
      facts.xlsx.historyNumber !== adoption.resolvedXlsxHistoryNumber
    ) {
      return review(facts, "xlsx_mapping_changed")
    }
    if (
      facts.current.historyNumber !== adoption.adoptedHistoryNumber &&
      facts.current.contentSha256 !== adoption.fieldSha256
    ) {
      return review(facts, "novel_external_conflict")
    }
    return resolved(facts, adoption.adoptedHistoryNumber, "active_adoption", "none")
  }

  const currentChanged =
    facts.baseline !== null &&
    (facts.baseline.contentSha256 !== facts.current.contentSha256 ||
      facts.baseline.historyNumber !== facts.current.historyNumber)
  if (currentChanged && facts.byteAudit === "editable_fields_only") {
    if (facts.current.historyNumber === null) return blocked(facts, "missing_history_number")
    if (
      facts.xlsx.kind === "selected" &&
      facts.xlsx.historyNumber !== facts.current.historyNumber
    ) {
      return review(facts, "novel_external_conflict")
    }
    return resolved(facts, facts.current.historyNumber, "external_edit", "create")
  }

  if (facts.xlsx.kind === "selected") {
    return resolved(facts, facts.xlsx.historyNumber, "xlsx", "none")
  }
  if (facts.current.historyNumber !== null) {
    return resolved(facts, facts.current.historyNumber, "embedded", "none")
  }
  return blocked(facts, "missing_history_number")
}
