import { Temporal } from "@js-temporal/polyfill"
import type {
  MeatWatchFetch,
  MeatWatchGateway,
  MeatWatchLookupResult,
} from "./meatwatch-gateway.ts"

const MTRACE_LOOKUP_URL =
  "http://data.ekape.or.kr/openapi-data/service/user/animalTrace/traceNoSearch"
const MTRACE_REQUEST_TIMEOUT_MS = 10_000
const MTRACE_SERVICE_KEY_MAX_LENGTH = 100

export type MtraceOpenApiGatewayOptions = {
  readonly fetcher?: MeatWatchFetch
  readonly serviceKey: string
}

export type MeatWatchFallbackGatewayOptions = {
  readonly meatWatch: MeatWatchGateway
  readonly mtrace: MeatWatchGateway
}

export function createMtraceOpenApiGateway(options: MtraceOpenApiGatewayOptions): MeatWatchGateway {
  const serviceKey = options.serviceKey.trim()
  if (serviceKey.length === 0 || serviceKey.length > MTRACE_SERVICE_KEY_MAX_LENGTH) {
    const reason = serviceKey.length === 0 ? "unconfigured" : "contract_unverified"
    return {
      checkConnection: async () => ({ kind: "blocked", reason }),
      lookupSlaughterPeriod: async () => ({
        ok: false,
        error: { kind: "unavailable", reason },
      }),
    }
  }

  return {
    checkConnection: async () => ({ kind: "connected" }),
    lookupSlaughterPeriod: (historyNumber) =>
      lookupMtraceRecord(options.fetcher ?? fetch, serviceKey, String(historyNumber)),
  }
}

export function createMeatWatchFallbackGateway(
  options: MeatWatchFallbackGatewayOptions,
): MeatWatchGateway {
  return {
    checkConnection: async () => {
      const meatWatchConnection = await options.meatWatch.checkConnection()
      switch (meatWatchConnection.kind) {
        case "connected":
          return meatWatchConnection
        case "blocked": {
          const mtraceConnection = await options.mtrace.checkConnection()
          switch (mtraceConnection.kind) {
            case "connected":
              return mtraceConnection
            case "blocked":
              return meatWatchConnection
            default: {
              const unreachable: never = mtraceConnection
              return unreachable
            }
          }
        }
        default: {
          const unreachable: never = meatWatchConnection
          return unreachable
        }
      }
    },
    lookupSlaughterPeriod: async (historyNumber) => {
      const meatWatchResult = await options.meatWatch.lookupSlaughterPeriod(historyNumber)
      switch (meatWatchResult.ok) {
        case true:
          return meatWatchResult
        case false:
          switch (meatWatchResult.error.kind) {
            case "unknown_record":
            case "unsupported_domestic_record":
              return options.mtrace.lookupSlaughterPeriod(historyNumber)
            case "malformed_response":
            case "network_failure":
            case "timeout":
            case "unavailable":
              return meatWatchResult
            default: {
              const unreachable: never = meatWatchResult.error
              return unreachable
            }
          }
      }
    },
  }
}

async function lookupMtraceRecord(
  fetcher: MeatWatchFetch,
  serviceKey: string,
  historyNumber: string,
): Promise<MeatWatchLookupResult> {
  const url = new URL(MTRACE_LOOKUP_URL)
  url.searchParams.set("optionNo", "3")
  url.searchParams.set("serviceKey", serviceKey)
  url.searchParams.set("traceNo", historyNumber)

  let response: Response
  try {
    response = await fetcher(url, {
      headers: { Accept: "application/xml" },
      signal: AbortSignal.timeout(MTRACE_REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    return {
      ok: false,
      error: { kind: isAbortError(error) ? "timeout" : "network_failure" },
    }
  }

  if (response.status === 401 || response.status === 403 || response.status === 404) {
    return { ok: false, error: { kind: "unavailable", reason: "approval_pending" } }
  }
  if (!response.ok) {
    return { ok: false, error: { kind: "network_failure" } }
  }
  return parseMtraceResponse(await response.text(), historyNumber)
}

function parseMtraceResponse(
  source: string,
  requestedHistoryNumber: string,
): MeatWatchLookupResult {
  const resultCode = singleElementText(source, "resultCode")
  if (resultCode === "03" || singleElementText(source, "totalCount") === "0") {
    return { ok: false, error: { kind: "unknown_record" } }
  }
  if (resultCode !== "00") {
    return { ok: false, error: { kind: "malformed_response" } }
  }

  const identifiers = ["cattleNo", "pigNo", "lotNo"].flatMap((tag) => {
    const value = singleElementText(source, tag)
    return value === null ? [] : [value]
  })
  const slaughterDate = parseMtraceDate(singleElementText(source, "butcheryYmd"))
  if (
    identifiers.length !== 1 ||
    identifiers[0] !== requestedHistoryNumber ||
    slaughterDate === null
  ) {
    return { ok: false, error: { kind: "malformed_response" } }
  }
  return {
    ok: true,
    slaughterPeriod: { endDate: null, startDate: slaughterDate },
  }
}

function singleElementText(source: string, tag: string): string | null {
  const pattern = new RegExp(`<${tag}>\\s*([^<]*)\\s*</${tag}>`, "gu")
  const matches = [...source.matchAll(pattern)]
  return matches.length === 1 ? (matches[0]?.[1]?.trim() ?? null) : null
}

function parseMtraceDate(value: string | null): Temporal.PlainDate | null {
  if (value === null || !/^\d{8}$/u.test(value)) {
    return null
  }
  try {
    return Temporal.PlainDate.from(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`)
  } catch {
    return null
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")
}
