import { Temporal } from "@js-temporal/polyfill"
import { readBoundedResponseText } from "./bounded-http-response.ts"
import { classifyHistoryProvider } from "./history-provider-routing.ts"
import type { HistoryNumber } from "./inventory-table.ts"

export {
  classifyHistoryProvider,
  createRoutedHistoryGateway,
} from "./history-provider-routing.ts"
export { createMtraceOpenApiGateway } from "./mtrace-gateway.ts"

export type MeatWatchBlockedReason =
  | "approval_pending"
  | "contract_unverified"
  | "malformed_response"
  | "network_failure"
  | "timeout"
  | "unconfigured"

const MEATWATCH_LOOKUP_BASE_URL = "https://www.meatwatch.go.kr/rest/selectDistbHistInfoWsrvDetail"
const MEATWATCH_PUBLISHED_SAMPLE_HISTORY_NUMBER = "803003009023"
const MEATWATCH_REQUEST_TIMEOUT_MS = 10_000
const MEATWATCH_SYSTEM_ID_MAX_LENGTH = 11

export type MeatWatchConnection =
  | { readonly kind: "blocked"; readonly reason: MeatWatchBlockedReason }
  | { readonly kind: "connected" }

export type SlaughterPeriod = {
  readonly endDate: Temporal.PlainDate | null
  readonly startDate: Temporal.PlainDate
}

export type MeatWatchLookupError =
  | { readonly kind: "unavailable"; readonly reason: MeatWatchBlockedReason }
  | { readonly kind: "unsupported_domestic_record" }
  | { readonly kind: "unknown_record" }
  | { readonly kind: "malformed_response" }
  | { readonly kind: "timeout" }
  | { readonly kind: "network_failure" }

export type MeatWatchLookupResult =
  | { readonly ok: true; readonly slaughterPeriod: SlaughterPeriod }
  | { readonly ok: false; readonly error: MeatWatchLookupError }

export type MeatWatchGateway = {
  readonly checkConnection: () => Promise<MeatWatchConnection>
  readonly lookupSlaughterPeriod: (historyNumber: HistoryNumber) => Promise<MeatWatchLookupResult>
}

export type MeatWatchFetch = (
  input: Request | string | URL,
  init?: RequestInit,
) => Promise<Response>

export type MeatWatchRestGatewayOptions = {
  readonly fetcher?: MeatWatchFetch
  readonly systemId: string
}

export function createBlockedMeatWatchGateway(reason: MeatWatchBlockedReason): MeatWatchGateway {
  return {
    checkConnection: async () => ({ kind: "blocked", reason }),
    lookupSlaughterPeriod: async () => ({
      ok: false,
      error: { kind: "unavailable", reason },
    }),
  }
}

export function createMeatWatchRestGateway(options: MeatWatchRestGatewayOptions): MeatWatchGateway {
  const systemId = options.systemId.trim()
  if (systemId.length === 0) {
    return createBlockedMeatWatchGateway("unconfigured")
  }
  if (systemId.length > MEATWATCH_SYSTEM_ID_MAX_LENGTH) {
    return createBlockedMeatWatchGateway("contract_unverified")
  }

  const lookup = (historyNumber: string) =>
    classifyHistoryProvider(historyNumber) === "mtrace_domestic"
      ? Promise.resolve({
          ok: false,
          error: { kind: "unsupported_domestic_record" },
        } as const)
      : lookupOfficialMeatWatchRecord(options.fetcher ?? fetch, systemId, historyNumber)

  return {
    checkConnection: async () => {
      const result = await lookup(MEATWATCH_PUBLISHED_SAMPLE_HISTORY_NUMBER)
      if (result.ok) {
        return { kind: "connected" }
      }
      if (result.error.kind === "unavailable") {
        return { kind: "blocked", reason: result.error.reason }
      }
      if (
        result.error.kind === "malformed_response" ||
        result.error.kind === "network_failure" ||
        result.error.kind === "timeout"
      ) {
        return { kind: "blocked", reason: result.error.kind }
      }
      return { kind: "blocked", reason: "contract_unverified" }
    },
    lookupSlaughterPeriod: (historyNumber) => lookup(String(historyNumber)),
  }
}

async function lookupOfficialMeatWatchRecord(
  fetcher: MeatWatchFetch,
  systemId: string,
  historyNumber: string,
): Promise<MeatWatchLookupResult> {
  const url = `${MEATWATCH_LOOKUP_BASE_URL}/${encodeURIComponent(systemId)}/${encodeURIComponent(historyNumber)}/list.do`
  let response: Response
  try {
    response = await fetcher(url, {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(MEATWATCH_REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    return {
      ok: false,
      error: { kind: isAbortError(error) ? "timeout" : "network_failure" },
    }
  }

  if (response.status === 401 || response.status === 403 || response.status === 404) {
    await response.body?.cancel()
    return {
      ok: false,
      error: { kind: "unavailable", reason: "approval_pending" },
    }
  }
  if (!response.ok) {
    await response.body?.cancel()
    return { ok: false, error: { kind: "network_failure" } }
  }

  let payload: unknown
  try {
    const source = await readBoundedResponseText(response)
    if (source === null) {
      return { ok: false, error: { kind: "malformed_response" } }
    }
    payload = JSON.parse(source)
  } catch {
    return { ok: false, error: { kind: "malformed_response" } }
  }
  return parseOfficialMeatWatchResponse(payload, historyNumber)
}

function parseOfficialMeatWatchResponse(
  payload: unknown,
  requestedHistoryNumber: string,
): MeatWatchLookupResult {
  if (!isUnknownRecord(payload)) {
    return { ok: false, error: { kind: "malformed_response" } }
  }
  if (payload["returnCode"] === "-102" || payload["returnCode"] === "-401") {
    return { ok: false, error: { kind: "unknown_record" } }
  }
  if (payload["returnCode"] !== "0" || payload["distbIdntfcNo"] !== requestedHistoryNumber) {
    return { ok: false, error: { kind: "malformed_response" } }
  }

  const startDate = parseOfficialDate(payload["butchfromDt"])
  const endDate = parseOptionalOfficialDate(payload["butchtoDt"])
  if (
    startDate === null ||
    endDate === undefined ||
    (endDate !== null && Temporal.PlainDate.compare(startDate, endDate) > 0)
  ) {
    return { ok: false, error: { kind: "malformed_response" } }
  }
  return {
    ok: true,
    slaughterPeriod: { endDate, startDate },
  }
}

function parseOfficialDate(value: unknown): Temporal.PlainDate | null {
  if (typeof value !== "string") {
    return null
  }
  const normalized = /^\d{8}$/u.test(value)
    ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
    : value
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(normalized)) {
    return null
  }
  try {
    return Temporal.PlainDate.from(normalized)
  } catch {
    return null
  }
}

function parseOptionalOfficialDate(value: unknown): Temporal.PlainDate | null | undefined {
  if (value === null || value === undefined || value === "") {
    return null
  }
  return parseOfficialDate(value) ?? undefined
}

function isUnknownRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")
}
