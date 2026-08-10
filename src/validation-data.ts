import type { HistoryNumber } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelMatch, LabelMatchError } from "./label-matching.ts"
import { matchLabelsToInventory } from "./label-matching.ts"
import type {
  MeatWatchBlockedReason,
  MeatWatchGateway,
  MeatWatchLookupError,
  SlaughterPeriod,
} from "./meatwatch-gateway.ts"
import { readFileSha256 } from "./source-integrity.ts"
import type { InventoryWorkbookError } from "./xlsx-reader.ts"
import { readInventoryWorkbook } from "./xlsx-reader.ts"

export type StandardLabelMatches = Extract<
  ReturnType<typeof matchLabelsToInventory>,
  { readonly ok: true }
>

export type StandardLabelDataResult =
  | {
      readonly inventoryHash: string
      readonly matching: StandardLabelMatches
      readonly ok: true
    }
  | {
      readonly error:
        | { readonly cause: InventoryWorkbookError; readonly kind: "inventory_workbook_failed" }
        | { readonly cause: LabelMatchError; readonly kind: "label_matching_failed" }
      readonly ok: false
    }

export async function readStandardLabelData(
  inventoryWorkbook: string,
  labels: readonly LabelFile[],
): Promise<StandardLabelDataResult> {
  const inventoryHash = await readFileSha256(inventoryWorkbook)
  if (inventoryHash === null) {
    return {
      ok: false,
      error: { cause: { kind: "unreadable_workbook" }, kind: "inventory_workbook_failed" },
    }
  }
  const inventory = await readInventoryWorkbook(inventoryWorkbook)
  if (!inventory.ok) {
    return { ok: false, error: { cause: inventory.error, kind: "inventory_workbook_failed" } }
  }
  const matching = matchLabelsToInventory(labels, inventory.rows)
  return matching.ok
    ? { inventoryHash, matching, ok: true }
    : { ok: false, error: { cause: matching.error, kind: "label_matching_failed" } }
}

export type SlaughterPeriodLookupResult =
  | { readonly ok: true; readonly periods: ReadonlyMap<string, SlaughterPeriod> }
  | {
      readonly error:
        | { readonly kind: "meatwatch_blocked"; readonly reason: MeatWatchBlockedReason }
        | {
            readonly cause: MeatWatchLookupError
            readonly historyNumber: string
            readonly kind: "meatwatch_lookup_failed"
          }
      readonly ok: false
    }

export async function lookupMatchedSlaughterPeriods(
  matches: readonly LabelMatch[],
  meatWatch: MeatWatchGateway,
): Promise<SlaughterPeriodLookupResult> {
  if (matches.length === 0) {
    return { ok: true, periods: new Map() }
  }
  const connection = await meatWatch.checkConnection()
  if (connection.kind === "blocked") {
    return { ok: false, error: { kind: "meatwatch_blocked", reason: connection.reason } }
  }
  const uniqueHistoryNumbers = new Map<string, HistoryNumber>()
  for (const match of matches) {
    uniqueHistoryNumbers.set(String(match.inventory.historyNumber), match.inventory.historyNumber)
  }
  const periods = new Map<string, SlaughterPeriod>()
  for (const [historyNumberText, historyNumber] of uniqueHistoryNumbers) {
    const lookup = await meatWatch.lookupSlaughterPeriod(historyNumber)
    if (!lookup.ok) {
      return {
        ok: false,
        error: {
          cause: lookup.error,
          historyNumber: historyNumberText,
          kind: "meatwatch_lookup_failed",
        },
      }
    }
    periods.set(historyNumberText, lookup.slaughterPeriod)
  }
  return { ok: true, periods }
}
