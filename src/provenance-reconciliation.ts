import { z } from "zod"
import { parseHistoryNumber } from "./inventory-table.ts"
import { latestStartFirst, selectVerifiedHistoryCandidate } from "./product-mapping.ts"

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
    kind: z.literal("candidates"),
    historyNumbers: z.array(HistoryNumberSchema).min(2),
    productMappingKey: ProductMappingKeySchema,
    choice: z
      .strictObject({
        historyNumber: HistoryNumberSchema,
        candidateHistoryNumbers: z.array(HistoryNumberSchema).min(2),
      })
      .optional(),
  }),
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
  latestPublished: z
    .strictObject({
      historyNumber: HistoryNumberSchema.nullable(),
      productMappingKey: ProductMappingKeySchema.nullable(),
      structuralFingerprint: z.string().trim().min(1).max(600).nullable(),
    })
    .nullable(),
  productIdentity: z.enum(["ambiguous", "missing", "unambiguous"]),
  providerVerification: z.enum(["invalid", "unavailable", "verified"]),
  slaughterPeriods: z.record(
    HistoryNumberSchema,
    z.strictObject({
      startDate: z.iso.date(),
      endDate: z.iso.date().nullable(),
    }),
  ),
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
  | "adoption_scope_changed"
  | "ambiguous_slaughter_dates"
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
      readonly kind: "history_choice_required"
      readonly historyNumbers: readonly string[]
      readonly candidateHistoryNumbers: readonly string[]
      readonly productMappingKey: string
    }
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

/**
 * Adoptions and publications recorded under another product identity describe what the label
 * used to be linked to. After an explicit relink or an XLSX rename they are not evidence for the
 * current product, so they are dropped; the label's own printed number stays a candidate.
 */
function withoutStaleProductFacts(
  facts: z.output<typeof ReconciliationInputSchema>,
): z.output<typeof ReconciliationInputSchema> {
  const product = facts.current.productMappingKey
  return {
    ...facts,
    activeAdoption:
      facts.activeAdoption?.productMappingKey === product ? facts.activeAdoption : null,
    latestPublished:
      facts.latestPublished === null || facts.latestPublished.productMappingKey === product
        ? facts.latestPublished
        : null,
  }
}

export function reconcileProvenance(input: ProvenanceReconciliationInput): ReconciliationResult {
  const parsed = ReconciliationInputSchema.parse(input)
  const facts = withoutStaleProductFacts(parsed)
  const staleProductHistories = [
    facts.activeAdoption === parsed.activeAdoption
      ? null
      : parsed.activeAdoption?.adoptedHistoryNumber,
    facts.latestPublished === parsed.latestPublished ? null : parsed.latestPublished?.historyNumber,
  ]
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

  // A hand-typed number that the ledger recorded for the previous product is that product's number.
  if (
    facts.byteAudit === "editable_fields_only" &&
    facts.current.historyNumber !== null &&
    facts.current.historyNumber !== facts.baseline?.historyNumber &&
    staleProductHistories.includes(facts.current.historyNumber)
  ) {
    return blocked(facts, "adoption_scope_changed")
  }
  if (facts.activeAdoption !== null) {
    const adoption = facts.activeAdoption
    if (adoption.structuralFingerprint !== facts.current.structuralFingerprint) {
      return blocked(facts, "adoption_scope_changed")
    }
  }
  if (
    facts.xlsx.kind !== "none" &&
    facts.xlsx.productMappingKey !== facts.current.productMappingKey
  ) {
    return blocked(facts, "ambiguous_product_identity")
  }
  if (
    facts.latestPublished?.historyNumber != null &&
    facts.latestPublished.structuralFingerprint !== facts.current.structuralFingerprint
  ) {
    return blocked(facts, "adoption_scope_changed")
  }
  const xlsxHistories =
    facts.xlsx.kind === "none"
      ? []
      : facts.xlsx.kind === "selected"
        ? [facts.xlsx.historyNumber]
        : facts.xlsx.historyNumbers
  let chosenXlsxHistory = facts.xlsx.kind === "selected" ? facts.xlsx.historyNumber : null
  if (facts.xlsx.kind === "candidates") {
    const selection = selectVerifiedHistoryCandidate(
      xlsxHistories,
      new Map(Object.entries(facts.slaughterPeriods)),
      facts.xlsx.choice,
    )
    if (selection.kind === "unverified") return blocked(facts, "provider_unavailable")
    if (selection.kind === "choice_required")
      return {
        baselineContentSha256: facts.baseline?.contentSha256 ?? null,
        currentContentSha256: facts.current.contentSha256,
        kind: "history_choice_required",
        historyNumbers: selection.historyNumbers,
        candidateHistoryNumbers: [...new Set(xlsxHistories)].sort(),
        productMappingKey: facts.xlsx.productMappingKey,
      }
    chosenXlsxHistory = selection.historyNumber
  }
  const candidates = [
    ...new Set(
      [
        facts.current.historyNumber,
        facts.activeAdoption?.adoptedHistoryNumber ?? null,
        facts.latestPublished?.historyNumber ?? null,
        facts.appCorrection?.historyNumber ?? null,
      ]
        .filter(
          (history): history is string => history !== null && !xlsxHistories.includes(history),
        )
        .concat(chosenXlsxHistory === null ? [] : [chosenXlsxHistory]),
    ),
  ]
  if (candidates.length === 0) return blocked(facts, "missing_history_number")
  for (const history of candidates) {
    const period = facts.slaughterPeriods[history]
    if (period === undefined || (period.endDate !== null && period.endDate < period.startDate)) {
      return blocked(facts, "provider_unavailable")
    }
  }
  const latest = candidates.find((history) =>
    candidates.every((competitor) => {
      if (history === competitor) return true
      const candidate = facts.slaughterPeriods[history]
      const other = facts.slaughterPeriods[competitor]
      return (
        candidate !== undefined &&
        other !== undefined &&
        candidate.startDate > (other.endDate ?? other.startDate)
      )
    }),
  )
  // Overlapping or tied verified periods are equally valid (2026-10-29 owner decision).
  const chosen =
    latest ?? latestStartFirst(candidates, new Map(Object.entries(facts.slaughterPeriods)))[0]
  if (chosen === undefined) return blocked(facts, "ambiguous_slaughter_dates")
  return resolvedLatest(facts, chosen, chosenXlsxHistory)
}

function resolvedLatest(
  facts: z.output<typeof ReconciliationInputSchema>,
  latest: string,
  chosenXlsxHistory: string | null,
): ReconciliationResult {
  if (latest === facts.activeAdoption?.adoptedHistoryNumber) {
    return resolved(facts, latest, "active_adoption", "none")
  }
  const source =
    latest === facts.appCorrection?.historyNumber
      ? "app_recorded"
      : latest === facts.latestPublished?.historyNumber
        ? "active_adoption"
        : latest === chosenXlsxHistory
          ? "xlsx"
          : facts.byteAudit === "editable_fields_only"
            ? "external_edit"
            : "embedded"
  return resolved(facts, latest, source, facts.activeAdoption === null ? "create" : "supersede")
}
