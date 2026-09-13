import { expect, test } from "bun:test"
import { Temporal } from "@js-temporal/polyfill"
import {
  candidateHistories,
  verifyHistories,
} from "../apps/desktop/electron/provenance-validation-history.ts"
import { xlsxSelectionFor } from "../apps/desktop/electron/provenance-validation-observations.ts"
import {
  decideLabel,
  type LabelEntry,
} from "../apps/desktop/electron/provenance-validation-reconcile.ts"
import { parseInventoryTable } from "../src/inventory-table.ts"
import type { LabelFile } from "../src/label-inventory.ts"
import { matchLabelsToInventory } from "../src/label-matching.ts"
import type { SlaughterPeriod } from "../src/meatwatch-gateway.ts"

const histories = ["915047900063", "915047900099"]
const label: LabelFile = {
  absolutePath: "/labels/수입삼겹살.lafx",
  relativePath: "수입삼겹살.lafx",
  fileName: "수입삼겹살.lafx",
  partName: "수입삼겹살",
  processing: null,
  weight: null,
  sha256: "a".repeat(64),
  size: 1,
}
function entryFor(): LabelEntry {
  const inventory = parseInventoryTable([
    ["품목", "상품명", "원산지", "이력번호"],
    ...histories.map((history) => ["수입 돼지고기", "수입삼겹살", "독일", history]),
  ])
  if (!inventory.ok) throw new Error(JSON.stringify(inventory.error))
  const matching = matchLabelsToInventory([label], inventory.rows)
  if (!matching.ok) throw new Error(JSON.stringify(matching.error))
  const xlsx = xlsxSelectionFor(matching, label.relativePath)
  if (xlsx.kind !== "candidates") throw new Error("Expected every same-product history")
  return {
    adoption: null,
    latestPublished: null,
    label,
    xlsx,
    original: { byteLength: 1, contentSha256: label.sha256, historyNumber: null },
    observation: {
      byteAudit: "unchanged",
      byteLength: 1,
      contentSha256: label.sha256,
      historyNumber: null,
      labelKey: "label",
      productMappingKey: xlsx.productMappingKey,
      relativePath: label.relativePath,
      safetyIssue: null,
      structuralFingerprint: "fingerprint",
    },
  }
}

test("XLSX duplicate histories reach real provenance verification and newest decision without a representative", async () => {
  const entry = entryFor()
  expect(entry.xlsx).toMatchObject({ kind: "candidates", historyNumbers: histories })
  expect("historyNumber" in entry.xlsx).toBe(false)
  const candidates = candidateHistories(entry, null)
  expect(candidates).toEqual(histories)
  const calls: string[] = []
  const periods = new Map<string, SlaughterPeriod>()
  const verified = await verifyHistories(
    {
      checkConnections: async () => ({ ok: true }),
      lookupSlaughterPeriod: async (history) => {
        calls.push(String(history))
        return {
          ok: true,
          slaughterPeriod: {
            startDate: Temporal.PlainDate.from(
              history === histories[0] ? "2026-08-01" : "2026-08-05",
            ),
            endDate: null,
          },
        }
      },
    },
    candidates,
    periods,
  )
  expect(calls).toEqual(histories)
  expect(verified.kind).toBe("verified")
  expect(
    decideLabel({
      ambiguous: false,
      baseline: null,
      correction: null,
      entry,
      providerVerification: "verified",
      periods,
      workspace: { rootIdentity: "root", workspaceId: "a" },
    }),
  ).toMatchObject({ kind: "resolved", decision: { historyNumber: histories[1], source: "xlsx" } })
})

test("provenance exposes a tied-history choice and accepts an exact-set selection", () => {
  const entry = entryFor()
  const periods = new Map(
    histories.map((history) => [
      history,
      { startDate: Temporal.PlainDate.from("2026-08-01"), endDate: null },
    ]),
  )
  const context = {
    ambiguous: false,
    baseline: null,
    correction: null,
    entry,
    providerVerification: "verified" as const,
    periods,
    workspace: { rootIdentity: "root", workspaceId: "a" },
  }
  expect(decideLabel(context)).toMatchObject({
    kind: "history_choice_required",
    historyNumbers: histories,
    candidateHistoryNumbers: histories,
  })
  expect(
    decideLabel({
      ...context,
      xlsxHistoryChoice: { historyNumber: "915047900099", candidateHistoryNumbers: histories },
    }),
  ).toMatchObject({ kind: "resolved", decision: { historyNumber: "915047900099" } })
})
