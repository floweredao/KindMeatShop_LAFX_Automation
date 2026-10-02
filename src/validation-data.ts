import {
  classifyHistoryProvider,
  type HistoryProvider,
  type RoutedHistoryGateway,
} from "./history-provider-routing.ts"
import type { HistoryNumber } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelMatchError } from "./label-matching.ts"
import { matchLabelsToInventory } from "./label-matching.ts"
import type {
  MeatWatchBlockedReason,
  MeatWatchLookupError,
  SlaughterPeriod,
} from "./meatwatch-gateway.ts"
import { inventoryProductIdentityKey, type ProductMappingBinding } from "./product-mapping.ts"
import type { InventoryWorkbookError } from "./xlsx-reader.ts"
import { readInventoryWorkbook } from "./xlsx-reader.ts"

export type StandardLabelMatches = Extract<
  ReturnType<typeof matchLabelsToInventory>,
  { readonly ok: true }
>

export type StandardLabelDataResult =
  | {
      /** Every XLSX product identity that lists each history number. */
      readonly historyOwners: ReadonlyMap<string, ReadonlySet<string>>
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
  bindings: readonly ProductMappingBinding[] = [],
  workspaceId?: string,
): Promise<StandardLabelDataResult> {
  const inventory = await readInventoryWorkbook(inventoryWorkbook)
  if (!inventory.ok) {
    return { ok: false, error: { cause: inventory.error, kind: "inventory_workbook_failed" } }
  }
  const matching = matchLabelsToInventory(labels, inventory.rows, bindings, workspaceId)
  const historyOwners = new Map<string, Set<string>>()
  for (const row of inventory.rows) {
    const owners = historyOwners.get(String(row.historyNumber)) ?? new Set<string>()
    owners.add(inventoryProductIdentityKey(row))
    historyOwners.set(String(row.historyNumber), owners)
  }
  return matching.ok
    ? { historyOwners, inventoryHash: inventory.sha256, matching, ok: true }
    : { ok: false, error: { cause: matching.error, kind: "label_matching_failed" } }
}

export type SlaughterPeriodLookupResult =
  | {
      readonly failedHistoryNumbers: ReadonlySet<string>
      readonly historyProviders: ReadonlyMap<string, HistoryProvider>
      readonly ok: true
      readonly periods: ReadonlyMap<string, SlaughterPeriod>
      readonly unknownHistoryNumbers: ReadonlySet<string>
    }
  | {
      readonly error: Extract<
        Awaited<ReturnType<RoutedHistoryGateway["checkConnections"]>>,
        { readonly ok: false }
      >
      readonly ok: false
    }

const maximumLookupDurationMs = 60_000

export async function lookupSlaughterPeriods(
  historyNumbers: readonly HistoryNumber[],
  historyGateway: RoutedHistoryGateway,
): Promise<SlaughterPeriodLookupResult> {
  if (historyNumbers.length === 0) {
    return {
      failedHistoryNumbers: new Set(),
      historyProviders: new Map(),
      ok: true,
      periods: new Map(),
      unknownHistoryNumbers: new Set(),
    }
  }
  const uniqueHistoryNumbers = new Map<string, HistoryNumber>()
  for (const historyNumber of historyNumbers) {
    uniqueHistoryNumbers.set(String(historyNumber), historyNumber)
  }
  const historyProviders = new Map(
    [...uniqueHistoryNumbers].map(([value]) => [value, classifyHistoryProvider(value)] as const),
  )
  const requiredProviders = [...new Set(historyProviders.values())]
  const lookupDeadline = Date.now() + maximumLookupDurationMs
  const connectionCheck = await withinDeadline(
    () => historyGateway.checkConnections(requiredProviders),
    lookupDeadline,
  )
  if (connectionCheck.kind === "timeout") {
    return {
      error: {
        failures: [{ provider: requiredProviders[0] ?? "meatwatch_import", reason: "timeout" }],
        ok: false,
      },
      ok: false,
    }
  }
  const connections = connectionCheck.value
  if (!connections.ok) {
    return { ok: false, error: connections }
  }
  const periods = new Map<string, SlaughterPeriod>()
  const failedHistoryNumbers = new Set<string>()
  const unknownHistoryNumbers = new Set<string>()
  for (const [historyNumberText, historyNumber] of uniqueHistoryNumbers) {
    const lookupResult = await withinDeadline(
      () => historyGateway.lookupSlaughterPeriod(historyNumber),
      lookupDeadline,
    )
    if (lookupResult.kind === "timeout") {
      return {
        error: {
          failures: [
            {
              historyNumber: historyNumberText,
              provider: historyProviders.get(historyNumberText) ?? "meatwatch_import",
              reason: "timeout",
            },
          ],
          ok: false,
        },
        ok: false,
      }
    }
    const lookup = lookupResult.value
    if (!lookup.ok) {
      if (lookup.error.kind === "unknown_record") {
        unknownHistoryNumbers.add(historyNumberText)
        continue
      }
      return {
        error: {
          failures: [
            {
              historyNumber: historyNumberText,
              provider: historyProviders.get(historyNumberText) ?? "meatwatch_import",
              reason: lookupFailureReason(lookup.error),
            },
          ],
          ok: false,
        },
        ok: false,
      }
    }
    periods.set(historyNumberText, lookup.slaughterPeriod)
  }
  return { failedHistoryNumbers, historyProviders, ok: true, periods, unknownHistoryNumbers }
}

async function withinDeadline<Result>(
  operation: () => Promise<Result>,
  deadline: number,
): Promise<{ readonly kind: "timeout" } | { readonly kind: "value"; readonly value: Result }> {
  const remaining = deadline - Date.now()
  if (remaining <= 0) return { kind: "timeout" }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<{ readonly kind: "timeout" }>((resolve) => {
    timer = setTimeout(() => resolve({ kind: "timeout" }), remaining)
  })
  const result = await Promise.race([
    operation().then((value) => ({ kind: "value" as const, value })),
    timeout,
  ])
  if (timer !== undefined) clearTimeout(timer)
  return result.kind === "value" && Date.now() >= deadline ? { kind: "timeout" } : result
}

export function lookupFailureReason(error: MeatWatchLookupError): MeatWatchBlockedReason {
  switch (error.kind) {
    case "unavailable":
      return error.reason
    case "malformed_response":
    case "network_failure":
    case "timeout":
      return error.kind
    case "unsupported_domestic_record":
    case "unknown_record":
      return "contract_unverified"
  }
}
