import type { HistoryNumber } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelMatchError } from "./label-matching.ts"
import { matchLabelsToInventory } from "./label-matching.ts"
import type {
  MeatWatchBlockedReason,
  MeatWatchGateway,
  SlaughterPeriod,
} from "./meatwatch-gateway.ts"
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
  const inventory = await readInventoryWorkbook(inventoryWorkbook)
  if (!inventory.ok) {
    return { ok: false, error: { cause: inventory.error, kind: "inventory_workbook_failed" } }
  }
  const matching = matchLabelsToInventory(labels, inventory.rows)
  return matching.ok
    ? { inventoryHash: inventory.sha256, matching, ok: true }
    : { ok: false, error: { cause: matching.error, kind: "label_matching_failed" } }
}

export type SlaughterPeriodLookupResult =
  | {
      readonly failedHistoryNumbers: ReadonlySet<string>
      readonly ok: true
      readonly periods: ReadonlyMap<string, SlaughterPeriod>
      readonly unknownHistoryNumbers: ReadonlySet<string>
    }
  | {
      readonly error: {
        readonly kind: "meatwatch_blocked"
        readonly reason: MeatWatchBlockedReason
      }
      readonly ok: false
    }

export async function lookupSlaughterPeriods(
  historyNumbers: readonly HistoryNumber[],
  meatWatch: MeatWatchGateway,
): Promise<SlaughterPeriodLookupResult> {
  if (historyNumbers.length === 0) {
    return {
      failedHistoryNumbers: new Set(),
      ok: true,
      periods: new Map(),
      unknownHistoryNumbers: new Set(),
    }
  }
  const connection = await meatWatch.checkConnection()
  if (connection.kind === "blocked") {
    return { ok: false, error: { kind: "meatwatch_blocked", reason: connection.reason } }
  }
  const uniqueHistoryNumbers = new Map<string, HistoryNumber>()
  for (const historyNumber of historyNumbers) {
    uniqueHistoryNumbers.set(String(historyNumber), historyNumber)
  }
  const periods = new Map<string, SlaughterPeriod>()
  const failedHistoryNumbers = new Set<string>()
  const unknownHistoryNumbers = new Set<string>()
  for (const [historyNumberText, historyNumber] of uniqueHistoryNumbers) {
    const lookup = await meatWatch.lookupSlaughterPeriod(historyNumber)
    if (!lookup.ok) {
      if (lookup.error.kind === "unknown_record") {
        unknownHistoryNumbers.add(historyNumberText)
        continue
      }
      failedHistoryNumbers.add(historyNumberText)
      continue
    }
    periods.set(historyNumberText, lookup.slaughterPeriod)
  }
  return { failedHistoryNumbers, ok: true, periods, unknownHistoryNumbers }
}
