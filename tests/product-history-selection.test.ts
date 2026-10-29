import { describe, expect, test } from "bun:test"
import { selectVerifiedHistoryCandidate } from "../src/product-mapping.ts"
import { reconcileProvenance } from "../src/provenance-reconciliation.ts"

const a = "915047900063"
const b = "915047900099"
const c = "915047900100"
const periods = new Map([
  [a, { startDate: "2026-08-01", endDate: "2026-08-03" }],
  [b, { startDate: "2026-08-04", endDate: "2026-08-06" }],
])
const input = {
  activeAdoption: null,
  appCorrection: null,
  baseline: null,
  byteAudit: "unchanged" as const,
  current: {
    contentSha256: "a".repeat(64),
    historyNumber: a,
    productMappingKey: "pork",
    relativePath: "pork.lafx",
    role: "field_current" as const,
    structuralFingerprint: "fingerprint",
  },
  latestPublished: null,
  productIdentity: "unambiguous" as const,
  providerVerification: "verified" as const,
  slaughterPeriods: Object.fromEntries(periods),
  sourceConsistency: "stable" as const,
  workspace: { kind: "trusted" as const, rootIdentity: "root", workspaceId: "a" },
  xlsx: { kind: "candidates" as const, historyNumbers: [a, b], productMappingKey: "pork" },
}

describe("same-product verified histories", () => {
  test("strict latest period wins in either row order", () => {
    for (const candidates of [
      [a, b],
      [b, a],
    ])
      expect(selectVerifiedHistoryCandidate(candidates, periods)).toEqual({
        kind: "selected",
        historyNumber: b,
      })
    expect(reconcileProvenance(input)).toMatchObject({
      kind: "resolved",
      effectiveHistoryNumber: b,
      effectiveSource: "xlsx",
    })
  })
  test("all histories must be verified, not just the first row", () => {
    expect(
      selectVerifiedHistoryCandidate(
        [a, b],
        new Map([[a, { startDate: "2026-08-01", endDate: "2026-08-03" }]]),
      ),
    ).toMatchObject({ kind: "unverified" })
  })
  test("ties and overlaps pick the latest start, then the lowest number, unless chosen", () => {
    const tied = new Map([
      [a, { startDate: "2026-08-04", endDate: "2026-08-05" }],
      [b, { startDate: "2026-08-04", endDate: "2026-08-06" }],
    ])
    const [first = ""] = [a, b].sort()
    expect(selectVerifiedHistoryCandidate([a, b], tied)).toEqual({
      kind: "selected",
      historyNumber: first,
    })
    expect(
      reconcileProvenance({ ...input, slaughterPeriods: Object.fromEntries(tied) }),
    ).toMatchObject({ kind: "resolved", effectiveHistoryNumber: first })
    const choice = { historyNumber: b, candidateHistoryNumbers: [a, b] }
    expect(selectVerifiedHistoryCandidate([a, b], tied, choice)).toEqual({
      kind: "selected",
      historyNumber: b,
    })
    expect(
      reconcileProvenance({
        ...input,
        slaughterPeriods: Object.fromEntries(tied),
        xlsx: { ...input.xlsx, choice },
      }),
    ).toMatchObject({ kind: "resolved", effectiveHistoryNumber: b })
  })
  test("stale candidate choice is ignored and strictly older choice cannot override latest", () => {
    const tied = new Map([
      [a, { startDate: "2026-08-04", endDate: "2026-08-05" }],
      [b, { startDate: "2026-08-04", endDate: "2026-08-06" }],
    ])
    expect(
      selectVerifiedHistoryCandidate([a, b], tied, {
        historyNumber: b,
        candidateHistoryNumbers: [b],
      }),
    ).toEqual({ kind: "selected", historyNumber: [a, b].sort()[0] ?? "" })
    expect(
      selectVerifiedHistoryCandidate([a, b], periods, {
        historyNumber: a,
        candidateHistoryNumbers: [a, b],
      }),
    ).toEqual({ kind: "selected", historyNumber: b })
  })
  test("an explicit lot choice does not override newer unrelated recorded history", () => {
    const choice = { historyNumber: b, candidateHistoryNumbers: [a, b] }
    const slaughterPeriods = {
      [a]: { startDate: "2026-08-04", endDate: "2026-08-05" },
      [b]: { startDate: "2026-08-04", endDate: "2026-08-06" },
      [c]: { startDate: "2026-08-07", endDate: null },
    }
    expect(
      reconcileProvenance({
        ...input,
        appCorrection: { historyNumber: c },
        slaughterPeriods,
        xlsx: { ...input.xlsx, choice },
      }),
    ).toMatchObject({ kind: "resolved", effectiveHistoryNumber: c })
  })
})
