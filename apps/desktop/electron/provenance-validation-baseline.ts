import type { LedgerBaseline, LedgerObservationInput } from "./provenance-ledger-contracts.ts"
import type { ProvenanceValidationRequest } from "./provenance-validation-contract.ts"
import type { DecisionScope } from "./provenance-validation-decisions.ts"

/** Originals are complete safety evidence; fields are only previously known or selected facts. */
export function recordBaselineObservations(
  request: ProvenanceValidationRequest,
  scope: DecisionScope,
  baseline: LedgerBaseline | null,
): void {
  const priorFields = new Map(
    baseline?.observations
      .filter((item) => item.role === "field_current")
      .map((item) => [item.labelKey, item]),
  )
  const observations: LedgerObservationInput[] = []
  for (const entry of scope.entries) {
    const current = entry.observation
    observations.push({
      byteLength: entry.original.byteLength,
      contentSha256: entry.original.contentSha256,
      historyNumber: entry.original.historyNumber,
      labelKey: current.labelKey,
      productMappingKey: current.productMappingKey,
      relativePath: current.relativePath,
      role: "original",
      structuralFingerprint: current.structuralFingerprint,
    })
    const field = scope.selectedPaths.has(current.relativePath)
      ? current
      : priorFields.get(current.labelKey)
    // A never-selected label has no semantic baseline to advance or reconstruct.
    if (field !== undefined) {
      observations.push({
        byteLength: field.byteLength,
        contentSha256: field.contentSha256,
        historyNumber: field.historyNumber,
        labelKey: field.labelKey,
        productMappingKey: field.productMappingKey,
        relativePath: field.relativePath,
        role: "field_current",
        structuralFingerprint: field.structuralFingerprint,
      })
    }
  }
  request.ledger.recordObservations(request.runId, observations)
}
