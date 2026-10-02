import {
  classifyHistoryProvider,
  type HistoryProviderFailure,
  type RoutedHistoryGateway,
} from "../../../src/history-provider-routing.ts"
import { parseHistoryNumber } from "../../../src/inventory-table.ts"
import type { SlaughterPeriod } from "../../../src/meatwatch-gateway.ts"
import { lookupFailureReason } from "../../../src/validation-data.ts"
import type { LabelEntry } from "./provenance-validation-reconcile.ts"

/** One routed gateway per run so preflight and the validation session share lookups. */
export function memoizeHistoryGateway(gateway: RoutedHistoryGateway): RoutedHistoryGateway {
  const connections = new Map<string, ReturnType<RoutedHistoryGateway["checkConnections"]>>()
  const lookups = new Map<string, ReturnType<RoutedHistoryGateway["lookupSlaughterPeriod"]>>()
  return {
    checkConnections: (providers) => {
      const key = [...providers].sort().join(",")
      const pending = connections.get(key) ?? gateway.checkConnections(providers)
      connections.set(key, pending)
      return pending
    },
    lookupSlaughterPeriod: (historyNumber) => {
      const key = String(historyNumber)
      const pending = lookups.get(key) ?? gateway.lookupSlaughterPeriod(historyNumber)
      lookups.set(key, pending)
      return pending
    },
  }
}

export function candidateHistories(
  entry: LabelEntry,
  correction: string | null,
): readonly string[] {
  return [
    ...new Set(
      [
        entry.observation.historyNumber,
        ...(entry.xlsx.kind === "selected"
          ? [entry.xlsx.historyNumber]
          : entry.xlsx.kind === "candidates"
            ? entry.xlsx.historyNumbers
            : []),
        entry.adoption?.adoptedHistoryNumber ?? null,
        entry.latestPublished?.historyNumber ?? null,
        correction,
      ].filter((value): value is string => value !== null),
    ),
  ]
}

export async function verifyHistories(
  gateway: RoutedHistoryGateway,
  candidates: readonly string[],
  periods: Map<string, SlaughterPeriod>,
): Promise<
  | { readonly kind: "invalid" | "verified" }
  | {
      readonly failure: HistoryProviderFailure
      readonly kind: "unavailable"
      /** `record`: the provider answered, but not usably for this one number. */
      readonly scope: "provider" | "record"
    }
> {
  let verification: "invalid" | "verified" = "verified"
  for (const candidate of candidates) {
    const historyNumber = parseHistoryNumber(candidate)
    if (historyNumber === null) {
      return { kind: "invalid" }
    }
    const lookup = await gateway.lookupSlaughterPeriod(historyNumber)
    if (lookup.ok) {
      periods.set(candidate, lookup.slaughterPeriod)
      continue
    }
    if (lookup.error.kind !== "unknown_record") {
      return {
        failure: {
          historyNumber: candidate,
          provider: classifyHistoryProvider(candidate),
          reason: lookupFailureReason(lookup.error),
        },
        kind: "unavailable",
        scope:
          lookup.error.kind === "malformed_response" ||
          lookup.error.kind === "unsupported_domestic_record"
            ? "record"
            : "provider",
      }
    }
    verification = "invalid"
  }
  return { kind: verification }
}
