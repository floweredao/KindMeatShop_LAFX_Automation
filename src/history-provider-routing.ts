import type { HistoryNumber } from "./inventory-table.ts"
import type {
  MeatWatchBlockedReason,
  MeatWatchGateway,
  MeatWatchLookupResult,
} from "./meatwatch-gateway.ts"

export type HistoryProvider = "meatwatch_import" | "mtrace_domestic"

export type HistoryProviderFailure = {
  readonly historyNumber?: string
  readonly provider: HistoryProvider
  readonly reason: MeatWatchBlockedReason
}

export type RequiredProviderCheck =
  | { readonly ok: true }
  | {
      readonly failures: readonly HistoryProviderFailure[]
      readonly ok: false
    }

export type RoutedHistoryGateway = {
  readonly checkConnections: (
    providers: readonly HistoryProvider[],
  ) => Promise<RequiredProviderCheck>
  readonly lookupSlaughterPeriod: (historyNumber: HistoryNumber) => Promise<MeatWatchLookupResult>
}

export function classifyHistoryProvider(historyNumber: string): HistoryProvider {
  const normalized = historyNumber.normalize("NFKC").trim().toUpperCase()
  return (normalized.length === 12 && (normalized.startsWith("0") || normalized.startsWith("1"))) ||
    normalized.startsWith("L0") ||
    normalized.startsWith("L1") ||
    normalized.startsWith("LOT0") ||
    normalized.startsWith("LOT1")
    ? "mtrace_domestic"
    : "meatwatch_import"
}

export function createRoutedHistoryGateway(options: {
  readonly meatWatchImport: MeatWatchGateway
  readonly mtraceDomestic: MeatWatchGateway
}): RoutedHistoryGateway {
  const gatewayFor = (provider: HistoryProvider) =>
    provider === "meatwatch_import" ? options.meatWatchImport : options.mtraceDomestic
  return {
    checkConnections: async (providers) => {
      const uniqueProviders = [...new Set(providers)]
      const results = await Promise.all(
        uniqueProviders.map(async (provider) => ({
          connection: await gatewayFor(provider).checkConnection(),
          provider,
        })),
      )
      const failures = results.flatMap(({ connection, provider }) =>
        connection.kind === "connected" ? [] : [{ provider, reason: connection.reason }],
      )
      return failures.length === 0 ? { ok: true } : { failures, ok: false }
    },
    lookupSlaughterPeriod: (historyNumber) =>
      gatewayFor(classifyHistoryProvider(String(historyNumber))).lookupSlaughterPeriod(
        historyNumber,
      ),
  }
}
