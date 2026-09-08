import { Temporal } from "@js-temporal/polyfill"
import { readBoundedResponseText } from "./bounded-http-response.ts"
import type {
  MeatWatchFetch,
  MeatWatchGateway,
  MeatWatchLookupError,
  MeatWatchLookupResult,
} from "./meatwatch-gateway.ts"
import {
  parseMtraceOpenApiLotMembers,
  parseMtraceOpenApiSlaughter,
} from "./mtrace-openapi-response.ts"

const MTRACE_LOOKUP_URL =
  "http://data.ekape.or.kr/openapi-data/service/user/animalTrace/traceNoSearch"
const MTRACE_PUBLISHED_SAMPLE_HISTORY_NUMBER = "002075264204"
const MTRACE_REQUEST_TIMEOUT_MS = 10_000
const MTRACE_LOOKUP_BUDGET_MS = 50_000
const MTRACE_SERVICE_KEY_MAX_LENGTH = 100
const MTRACE_SUPPLIED_KEY_MAX_LENGTH = MTRACE_SERVICE_KEY_MAX_LENGTH * 3
const LOT_MEMBER_BATCH_SIZE = 4

export type MtraceOpenApiGatewayOptions = {
  readonly fetcher?: MeatWatchFetch
  readonly serviceKey: string
}

type MtraceRecord =
  | { readonly kind: "individual"; readonly species: "cattle" | "pig" }
  | { readonly kind: "lot"; readonly species: "cattle" | "pig" }

type MtraceTextResult =
  | { readonly ok: true; readonly source: string }
  | { readonly error: MeatWatchLookupError; readonly ok: false }

export function createMtraceOpenApiGateway(options: MtraceOpenApiGatewayOptions): MeatWatchGateway {
  const suppliedServiceKey = options.serviceKey.trim()
  const serviceKey = decodeServiceKey(suppliedServiceKey)
  if (
    suppliedServiceKey.length === 0 ||
    suppliedServiceKey.length > MTRACE_SUPPLIED_KEY_MAX_LENGTH ||
    serviceKey.length > MTRACE_SERVICE_KEY_MAX_LENGTH
  ) {
    const reason = suppliedServiceKey.length === 0 ? "unconfigured" : "contract_unverified"
    return {
      checkConnection: async () => ({ kind: "blocked", reason }),
      lookupSlaughterPeriod: async () => ({
        ok: false,
        error: { kind: "unavailable", reason },
      }),
    }
  }

  const fetcher = options.fetcher ?? fetch
  return {
    checkConnection: async () => {
      const lookup = await lookupIndividual(
        fetcher,
        serviceKey,
        MTRACE_PUBLISHED_SAMPLE_HISTORY_NUMBER,
        "cattle",
        Date.now() + MTRACE_REQUEST_TIMEOUT_MS,
      )
      if (lookup.ok || lookup.error.kind === "unknown_record") {
        return { kind: "connected" }
      }
      return {
        kind: "blocked",
        reason:
          lookup.error.kind === "unavailable"
            ? lookup.error.reason
            : lookup.error.kind === "unsupported_domestic_record"
              ? "contract_unverified"
              : lookup.error.kind,
      }
    },
    lookupSlaughterPeriod: (historyNumber) =>
      lookupMtraceRecord(
        fetcher,
        serviceKey,
        normalizeHistoryNumber(String(historyNumber)),
        Date.now() + MTRACE_LOOKUP_BUDGET_MS,
      ),
  }
}

async function lookupMtraceRecord(
  fetcher: MeatWatchFetch,
  serviceKey: string,
  historyNumber: string,
  deadline: number,
): Promise<MeatWatchLookupResult> {
  const record = classifyMtraceRecord(historyNumber)
  if (record === null) {
    return { ok: false, error: { kind: "unsupported_domestic_record" } }
  }
  return record.kind === "individual"
    ? lookupIndividual(fetcher, serviceKey, historyNumber, record.species, deadline)
    : lookupLot(fetcher, serviceKey, historyNumber, record.species, deadline)
}

async function lookupIndividual(
  fetcher: MeatWatchFetch,
  serviceKey: string,
  historyNumber: string,
  species: "cattle" | "pig",
  deadline: number,
): Promise<MeatWatchLookupResult> {
  const response = await requestMtraceOpenApi(fetcher, serviceKey, historyNumber, "3", deadline)
  return response.ok
    ? parseMtraceOpenApiSlaughter(response.source, historyNumber, species)
    : response
}

async function lookupLot(
  fetcher: MeatWatchFetch,
  serviceKey: string,
  historyNumber: string,
  species: "cattle" | "pig",
  deadline: number,
): Promise<MeatWatchLookupResult> {
  const response = await requestMtraceOpenApi(fetcher, serviceKey, historyNumber, "9", deadline)
  if (!response.ok) return response

  const parsedMembers = parseMtraceOpenApiLotMembers(response.source, historyNumber, species)
  if (!parsedMembers.ok) return parsedMembers

  let earliest: Temporal.PlainDate | null = null
  let latest: Temporal.PlainDate | null = null
  for (let index = 0; index < parsedMembers.value.length; index += LOT_MEMBER_BATCH_SIZE) {
    const batch = parsedMembers.value.slice(index, index + LOT_MEMBER_BATCH_SIZE)
    const results = await Promise.all(
      batch.map((member) => lookupIndividual(fetcher, serviceKey, member, species, deadline)),
    )
    for (const result of results) {
      if (!result.ok) return result
      if (
        earliest === null ||
        Temporal.PlainDate.compare(result.slaughterPeriod.startDate, earliest) < 0
      ) {
        earliest = result.slaughterPeriod.startDate
      }
      const end = result.slaughterPeriod.endDate ?? result.slaughterPeriod.startDate
      if (latest === null || Temporal.PlainDate.compare(end, latest) > 0) latest = end
    }
  }

  return earliest === null
    ? { ok: false, error: { kind: "malformed_response" } }
    : {
        ok: true,
        slaughterPeriod: {
          endDate: latest !== null && !latest.equals(earliest) ? latest : null,
          startDate: earliest,
        },
      }
}

async function requestMtraceOpenApi(
  fetcher: MeatWatchFetch,
  serviceKey: string,
  historyNumber: string,
  optionNo: "3" | "9",
  deadline: number,
): Promise<MtraceTextResult> {
  const remaining = deadline - Date.now()
  if (remaining <= 0) {
    return { ok: false, error: { kind: "timeout" } }
  }
  const url = new URL(MTRACE_LOOKUP_URL)
  url.searchParams.set("optionNo", optionNo)
  url.searchParams.set("serviceKey", serviceKey)
  url.searchParams.set("traceNo", historyNumber)

  let response: Response
  try {
    response = await fetcher(url, {
      headers: { Accept: "application/xml" },
      redirect: "error",
      signal: AbortSignal.timeout(Math.min(MTRACE_REQUEST_TIMEOUT_MS, remaining)),
    })
  } catch (error) {
    return {
      ok: false,
      error: { kind: isAbortError(error) ? "timeout" : "network_failure" },
    }
  }
  if (response.status === 401 || response.status === 403 || response.status === 404) {
    await response.body?.cancel()
    return { ok: false, error: { kind: "unavailable", reason: "approval_pending" } }
  }
  if (!response.ok) {
    await response.body?.cancel()
    return { ok: false, error: { kind: "network_failure" } }
  }
  try {
    const source = await readBoundedResponseText(response)
    return source === null
      ? { ok: false, error: { kind: "malformed_response" } }
      : { ok: true, source }
  } catch {
    return { ok: false, error: { kind: "malformed_response" } }
  }
}

function classifyMtraceRecord(historyNumber: string): MtraceRecord | null {
  if (/^0\d{11}$/u.test(historyNumber)) {
    return { kind: "individual", species: "cattle" }
  }
  if (/^1\d{11}$/u.test(historyNumber)) {
    return { kind: "individual", species: "pig" }
  }
  const lot = historyNumber.match(/^(?:L|LOT)([01])\d{1,26}$/u)
  return lot?.[1] === "0"
    ? { kind: "lot", species: "cattle" }
    : lot?.[1] === "1"
      ? { kind: "lot", species: "pig" }
      : null
}

function normalizeHistoryNumber(value: string): string {
  return value
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^A-Z0-9]/gu, "")
}

function decodeServiceKey(value: string): string {
  if (!/%[0-9A-F]{2}/iu.test(value)) return value
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")
}
