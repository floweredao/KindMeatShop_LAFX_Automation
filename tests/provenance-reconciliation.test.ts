import { describe, expect, test } from "bun:test"
import {
  type ProvenanceReconciliationInput,
  reconcileProvenance,
} from "../src/provenance-reconciliation.ts"

const sha = (digit: string): string => digit.repeat(64)

function facts(
  overrides: Partial<ProvenanceReconciliationInput> = {},
): ProvenanceReconciliationInput {
  return {
    activeAdoption: null,
    appCorrection: null,
    baseline: {
      contentSha256: sha("1"),
      historyNumber: "803003009023",
      productMappingKey: "beef:loin",
      relativePath: "beef/loin.lafx",
      role: "field_current",
      structuralFingerprint: "lafx:v1:history-field-a",
    },
    byteAudit: "unchanged",
    current: {
      contentSha256: sha("1"),
      historyNumber: "803003009023",
      productMappingKey: "beef:loin",
      relativePath: "beef/loin.lafx",
      role: "field_current",
      structuralFingerprint: "lafx:v1:history-field-a",
    },
    productIdentity: "unambiguous",
    providerVerification: "verified",
    latestPublished: null,
    slaughterPeriods: {
      "803003009023": { startDate: "2026-08-20", endDate: null },
      "915047900063": { startDate: "2026-08-25", endDate: null },
      "912009700435": { startDate: "2026-08-29", endDate: null },
      "951089200145": { startDate: "2026-08-30", endDate: null },
      "112345678901": { startDate: "2026-08-31", endDate: null },
    },
    sourceConsistency: "stable",
    workspace: {
      kind: "trusted",
      rootIdentity: "volume:shop-a",
      workspaceId: "workspace-a",
    },
    xlsx: {
      historyNumber: "915047900063",
      kind: "selected",
      productMappingKey: "beef:loin",
    },
    ...overrides,
  }
}

const activeAdoption = {
  adoptedHistoryNumber: "912009700435",
  fieldSha256: sha("2"),
  status: "active" as const,
  productMappingKey: "beef:loin",
  resolvedXlsxHistoryNumber: "915047900063",
  structuralFingerprint: "lafx:v1:history-field-a",
}

function editedCurrent(historyNumber: string, contentSha256 = sha("2")) {
  return {
    contentSha256,
    historyNumber,
    productMappingKey: "beef:loin",
    relativePath: "beef/loin.lafx",
    role: "field_current" as const,
    structuralFingerprint: "lafx:v1:history-field-a",
  }
}

describe("provenance reconciliation happy paths", () => {
  test("first_run_uses_xlsx_without_a_prior_baseline", () => {
    const result = reconcileProvenance(facts({ baseline: null }))

    expect(result).toEqual({
      baselineContentSha256: null,
      currentContentSha256: sha("1"),
      effectiveHistoryNumber: "915047900063",
      effectiveSource: "xlsx",
      kind: "resolved",
      transition: "create",
    })
  })

  test("normal_run_commits_baseline", () => {
    // Given: an unchanged trusted label with an unambiguous XLSX history
    const input = facts()

    // When: provenance is reconciled
    const result = reconcileProvenance(input)

    // Then: newer XLSX creates an adoption and exact hashes are retained
    expect(result).toEqual({
      baselineContentSha256: sha("1"),
      currentContentSha256: sha("1"),
      effectiveHistoryNumber: "915047900063",
      effectiveSource: "xlsx",
      kind: "resolved",
      transition: "create",
    })
  })

  test("app_adoption_reuses_without_prompt", () => {
    // Given: the current field exactly matches an accepted app adoption
    const input = facts({
      activeAdoption,
      byteAudit: "editable_fields_only",
      current: editedCurrent("912009700435"),
    })

    // When: provenance is reconciled
    const result = reconcileProvenance(input)

    // Then: the accepted adoption remains effective with no new transition
    expect(result).toEqual({
      baselineContentSha256: sha("1"),
      currentContentSha256: sha("2"),
      effectiveHistoryNumber: "912009700435",
      effectiveSource: "active_adoption",
      kind: "resolved",
      transition: "none",
    })
  })

  test("external_edit_matching_xlsx_auto_adopts", () => {
    // Given: a strict editable-field-only external change matching current XLSX
    const input = facts({
      byteAudit: "editable_fields_only",
      current: editedCurrent("915047900063"),
    })

    // When: provenance is reconciled
    const result = reconcileProvenance(input)

    // Then: it is adopted automatically without review
    expect(result).toMatchObject({
      effectiveHistoryNumber: "915047900063",
      effectiveSource: "xlsx",
      kind: "resolved",
      transition: "create",
    })
  })

  test("xlsx_catch_up_retains_the_db_candidate", () => {
    // Given: XLSX has caught up to the accepted field adoption
    const input = facts({
      activeAdoption,
      byteAudit: "editable_fields_only",
      current: editedCurrent("912009700435"),
      xlsx: {
        historyNumber: "912009700435",
        kind: "selected",
        productMappingKey: "beef:loin",
      },
    })

    // When: provenance is reconciled
    const result = reconcileProvenance(input)

    // Then: DB protection stays active even when every source agrees
    expect(result).toMatchObject({
      effectiveHistoryNumber: "912009700435",
      effectiveSource: "active_adoption",
      kind: "resolved",
      transition: "none",
    })
  })

  test("app_recorded_correction_supersedes_an_active_adoption", () => {
    // Given: explicit app intent records a different verified history
    const input = facts({
      activeAdoption,
      appCorrection: { historyNumber: "951089200145" },
      byteAudit: "editable_fields_only",
      current: editedCurrent("951089200145", sha("4")),
    })

    // When: provenance is reconciled
    const result = reconcileProvenance(input)

    // Then: explicit intent supersedes the prior adoption
    expect(result).toMatchObject({
      effectiveHistoryNumber: "951089200145",
      effectiveSource: "app_recorded",
      kind: "resolved",
      transition: "supersede",
    })
  })

  test("validated_embedded_history_is_fallback_when_xlsx_has_no_history", () => {
    // Given: XLSX has no mapped history and embedded history is provider-verified
    const input = facts({ xlsx: { kind: "none" } })

    // When: provenance is reconciled
    const result = reconcileProvenance(input)

    // Then: the embedded value is the deterministic fallback
    expect(result).toMatchObject({
      effectiveHistoryNumber: "803003009023",
      effectiveSource: "embedded",
      kind: "resolved",
      transition: "create",
    })
  })
})

describe("provenance reconciliation adversarial paths", () => {
  test.each([
    // Ties and overlaps are equally valid verified numbers (2026-10-29 owner decision): the
    // latest start wins, then the lowest number.
    ["equal", "2026-08-25", null, "803003009023"],
    ["overlap", "2026-08-24", "2026-08-29", "915047900063"],
    ["touching", "2026-08-20", "2026-08-25", "915047900063"],
    ["strictly older", "2026-08-20", "2026-08-24", "915047900063"],
  ] as const)(
    "%s_periods_resolve_to_the_latest_start_without_asking",
    (_name, startDate, endDate, expected) => {
      // Given
      const input = facts({
        slaughterPeriods: {
          "803003009023": { startDate, endDate },
          "915047900063": { startDate: "2026-08-25", endDate: null },
        },
      })
      // When
      const result = reconcileProvenance(input)
      // Then
      expect(result).toMatchObject({ kind: "resolved", effectiveHistoryNumber: expected })
    },
  )

  test("a_date_tie_with_an_active_db_candidate_resolves_without_asking", () => {
    // Given
    const input = facts({
      activeAdoption,
      slaughterPeriods: {
        ...facts().slaughterPeriods,
        "912009700435": { startDate: "2026-08-25", endDate: null },
      },
    })
    // When
    const result = reconcileProvenance(input)
    // Then
    expect(result.kind).toBe("resolved")
  })

  test("missing_or_reversed_period_evidence_is_unavailable", () => {
    // Given
    const inputs = [
      facts({ slaughterPeriods: {} }),
      facts({
        slaughterPeriods: {
          ...facts().slaughterPeriods,
          "803003009023": { startDate: "2026-08-30", endDate: "2026-08-20" },
        },
      }),
    ]
    // When
    const results = inputs.map(reconcileProvenance)
    // Then
    for (const result of results)
      expect(result).toMatchObject({ kind: "blocked", reason: "provider_unavailable" })
  })

  test("a_relinked_label_ignores_the_previous_product_adoption", () => {
    // Given: the adoption was recorded while the label was linked to another product.
    const input = facts({
      activeAdoption: { ...activeAdoption, productMappingKey: "beef:rib" },
      appCorrection: { historyNumber: "951089200145" },
    })
    // When
    const result = reconcileProvenance(input)
    // Then: the old product's adopted number is not a candidate; the verified correction wins.
    expect(result).toMatchObject({
      kind: "resolved",
      effectiveHistoryNumber: "951089200145",
      effectiveSource: "app_recorded",
    })
  })

  test("a_relinked_label_keeps_its_xlsx_number_over_the_previous_product_adoption", () => {
    // Given
    const input = facts({
      activeAdoption: { ...activeAdoption, productMappingKey: "beef:rib" },
    })
    // When
    const result = reconcileProvenance(input)
    // Then
    expect(result).toMatchObject({
      kind: "resolved",
      effectiveHistoryNumber: "915047900063",
      effectiveSource: "xlsx",
    })
  })

  test("a_legacy_published_candidate_must_match_product_and_structure", () => {
    // Given
    const input = facts({
      latestPublished: {
        historyNumber: "912009700435",
        productMappingKey: "beef:loin",
        structuralFingerprint: "another-structure",
      },
    })
    // When
    const result = reconcileProvenance(input)
    // Then
    expect(result).toMatchObject({ kind: "blocked", reason: "adoption_scope_changed" })
  })

  test("newer_external_history_resolves_without_review", () => {
    const result = reconcileProvenance(
      facts({ byteAudit: "editable_fields_only", current: editedCurrent("912009700435") }),
    )

    expect(result).toEqual({
      baselineContentSha256: sha("1"),
      currentContentSha256: sha("2"),
      effectiveHistoryNumber: "912009700435",
      effectiveSource: "external_edit",
      kind: "resolved",
      transition: "create",
    })
  })

  test("repeated_decision_does_not_request_review_again", () => {
    const result = reconcileProvenance(
      facts({
        activeAdoption,
        byteAudit: "editable_fields_only",
        current: editedCurrent("912009700435"),
      }),
    )

    expect(result).toMatchObject({
      effectiveHistoryNumber: "912009700435",
      effectiveSource: "active_adoption",
      kind: "resolved",
      transition: "none",
    })
  })

  test("exact_field_hash_cannot_preserve_an_older_xlsx_choice", () => {
    // Given
    const xlsxChoice = {
      ...activeAdoption,
      adoptedHistoryNumber: "915047900063",
    }

    // When
    const result = reconcileProvenance(
      facts({
        activeAdoption: xlsxChoice,
        byteAudit: "editable_fields_only",
        current: editedCurrent("912009700435"),
      }),
    )

    // Then
    expect(result).toMatchObject({
      effectiveHistoryNumber: "912009700435",
      effectiveSource: "external_edit",
      kind: "resolved",
      transition: "supersede",
    })
  })

  test("changed_field_hash_still_uses_strictly_newer_current", () => {
    // Given
    const xlsxChoice = {
      ...activeAdoption,
      adoptedHistoryNumber: "915047900063",
    }

    // When
    const result = reconcileProvenance(
      facts({
        activeAdoption: xlsxChoice,
        byteAudit: "editable_fields_only",
        current: editedCurrent("912009700435", sha("3")),
      }),
    )

    // Then
    expect(result).toMatchObject({
      effectiveHistoryNumber: "912009700435",
      kind: "resolved",
      transition: "supersede",
    })
  })

  test("newer_third_xlsx_supersedes_an_older_xlsx_adoption", () => {
    // Given
    const xlsxChoice = {
      ...activeAdoption,
      adoptedHistoryNumber: "915047900063",
    }

    // When
    const result = reconcileProvenance(
      facts({
        activeAdoption: xlsxChoice,
        byteAudit: "editable_fields_only",
        current: editedCurrent("912009700435"),
        xlsx: {
          historyNumber: "112345678901",
          kind: "selected",
          productMappingKey: "beef:loin",
        },
      }),
    )

    // Then
    expect(result).toMatchObject({
      effectiveHistoryNumber: "112345678901",
      effectiveSource: "xlsx",
      kind: "resolved",
      transition: "supersede",
    })
  })

  test("newer_third_xlsx_supersedes_a_current_adoption", () => {
    const result = reconcileProvenance(
      facts({
        activeAdoption,
        byteAudit: "editable_fields_only",
        current: editedCurrent("912009700435"),
        xlsx: {
          historyNumber: "112345678901",
          kind: "selected",
          productMappingKey: "beef:loin",
        },
      }),
    )

    expect(result).toEqual({
      baselineContentSha256: sha("1"),
      currentContentSha256: sha("2"),
      effectiveHistoryNumber: "112345678901",
      effectiveSource: "xlsx",
      kind: "resolved",
      transition: "supersede",
    })
  })

  test("active_adoption_scope_change_blocks_selection", () => {
    const result = reconcileProvenance(
      facts({
        activeAdoption,
        byteAudit: "editable_fields_only",
        current: {
          ...editedCurrent("912009700435"),
          productMappingKey: "beef:rib",
        },
        xlsx: {
          historyNumber: "915047900063",
          kind: "selected",
          productMappingKey: "beef:rib",
        },
      }),
    )

    expect(result).toMatchObject({
      kind: "blocked",
      reason: "adoption_scope_changed",
    })
  })

  test.each([
    ["unsafe bytes", { byteAudit: "unsafe" }, "unsafe_byte_scope"],
    ["wrong root", { workspace: { kind: "wrong_root" } }, "wrong_root"],
    ["partial scan", { sourceConsistency: "partial" }, "partial_observation"],
    ["membership mismatch", { sourceConsistency: "membership_mismatch" }, "membership_mismatch"],
    ["API unavailable", { providerVerification: "unavailable" }, "provider_unavailable"],
    ["API invalid", { providerVerification: "invalid" }, "provider_invalid"],
    ["source race", { sourceConsistency: "race" }, "source_race"],
    ["ambiguous product", { productIdentity: "ambiguous" }, "ambiguous_product_identity"],
    ["missing product", { productIdentity: "missing" }, "missing_product_identity"],
  ] as const)("%s blocks without changing trusted state", (_name, override, reason) => {
    // Given: one untrusted boundary fact
    const input = facts(override)

    // When: provenance is reconciled
    const result = reconcileProvenance(input)

    // Then: no adoption transition is emitted and exact hashes are retained
    expect(result).toEqual({
      baselineContentSha256: sha("1"),
      currentContentSha256: sha("1"),
      kind: "blocked",
      reason,
    })
  })
})
