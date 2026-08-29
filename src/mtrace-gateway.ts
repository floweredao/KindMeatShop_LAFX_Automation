import { Temporal } from "@js-temporal/polyfill"
import { z } from "zod"
import type {
  MeatWatchFetch,
  MeatWatchGateway,
  MeatWatchLookupError,
  MeatWatchLookupResult,
} from "./meatwatch-gateway.ts"
import {
  individualResultUrl,
  lotResultUrl,
  MTRACE_CLASSIFIER_URL,
  normalizeRequestedHistoryNumber,
  requestMtraceText,
} from "./mtrace-public-http.ts"
import {
  type MtraceSpecies,
  parseMtraceIndividualResponse,
  parseMtraceLotMembers,
} from "./mtrace-public-response.ts"

const MTRACE_PUBLISHED_SAMPLE_HISTORY_NUMBER = "002075264204"
const MTRACE_LOOKUP_BUDGET_MS = 50_000
const LOT_MEMBER_BATCH_SIZE = 4

const MtraceClassificationSchema = z.strictObject({
  noType: z.string(),
  type: z.string(),
})

type MtraceClassification = {
  readonly kind: "individual" | "lot"
  readonly species: MtraceSpecies
}
type MtraceClassificationResult =
  | { readonly ok: true; readonly value: MtraceClassification }
  | { readonly error: MeatWatchLookupError; readonly ok: false }

export type MtracePublicGatewayOptions = {
  readonly fetcher?: MeatWatchFetch
}

export function createMtracePublicGateway(
  options: MtracePublicGatewayOptions = {},
): MeatWatchGateway {
  const fetcher = options.fetcher ?? fetch
  return {
    checkConnection: async () => {
      const lookup = await lookupMtraceRecord(
        fetcher,
        MTRACE_PUBLISHED_SAMPLE_HISTORY_NUMBER,
        Date.now() + MTRACE_LOOKUP_BUDGET_MS,
      )
      if (lookup.ok) {
        return { kind: "connected" }
      }
      if (
        lookup.error.kind === "malformed_response" ||
        lookup.error.kind === "network_failure" ||
        lookup.error.kind === "timeout"
      ) {
        return { kind: "blocked", reason: lookup.error.kind }
      }
      return { kind: "blocked", reason: "contract_unverified" }
    },
    lookupSlaughterPeriod: (historyNumber) =>
      lookupMtraceRecord(
        fetcher,
        normalizeRequestedHistoryNumber(String(historyNumber)),
        Date.now() + MTRACE_LOOKUP_BUDGET_MS,
      ),
  }
}

async function lookupMtraceRecord(
  fetcher: MeatWatchFetch,
  historyNumber: string,
  deadline: number,
): Promise<MeatWatchLookupResult> {
  const classification = await classifyMtraceRecord(fetcher, historyNumber, deadline)
  if (!classification.ok) {
    return classification
  }
  if (classification.value.kind === "individual") {
    return lookupMtraceIndividual(fetcher, historyNumber, classification.value.species, deadline)
  }
  return lookupMtraceLot(fetcher, historyNumber, classification.value.species, deadline)
}

async function classifyMtraceRecord(
  fetcher: MeatWatchFetch,
  historyNumber: string,
  deadline: number,
): Promise<MtraceClassificationResult> {
  const response = await requestMtraceText(
    fetcher,
    MTRACE_CLASSIFIER_URL,
    {
      body: new URLSearchParams({ searchNo: historyNumber }).toString(),
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      },
      method: "POST",
    },
    deadline,
  )
  if (!response.ok) {
    return response
  }

  let payload: unknown
  try {
    payload = JSON.parse(response.source)
  } catch {
    return { ok: false, error: { kind: "malformed_response" } }
  }
  if (isEmptyRecord(payload)) {
    return { ok: false, error: { kind: "unknown_record" } }
  }
  const parsed = MtraceClassificationSchema.safeParse(payload)
  if (!parsed.success) {
    return { ok: false, error: { kind: "malformed_response" } }
  }

  switch (`${parsed.data.type}:${parsed.data.noType}`) {
    case "CATTLE:CATTLE_NO":
      return { ok: true, value: { kind: "individual", species: "cattle" } }
    case "CATTLE:LOT_NO":
      return { ok: true, value: { kind: "lot", species: "cattle" } }
    case "PIG:PIG_NO":
      return { ok: true, value: { kind: "individual", species: "pig" } }
    case "PIG:LOT_NO":
      return { ok: true, value: { kind: "lot", species: "pig" } }
    default:
      return { ok: false, error: { kind: "unsupported_domestic_record" } }
  }
}

async function lookupMtraceIndividual(
  fetcher: MeatWatchFetch,
  historyNumber: string,
  species: MtraceSpecies,
  deadline: number,
): Promise<MeatWatchLookupResult> {
  const response = await requestMtraceText(
    fetcher,
    individualResultUrl(historyNumber, species),
    {
      headers: { Accept: "text/html" },
    },
    deadline,
  )
  return response.ok
    ? parseMtraceIndividualResponse(response.source, historyNumber, species)
    : response
}

async function lookupMtraceLot(
  fetcher: MeatWatchFetch,
  historyNumber: string,
  species: MtraceSpecies,
  deadline: number,
): Promise<MeatWatchLookupResult> {
  const response = await requestMtraceText(
    fetcher,
    lotResultUrl(historyNumber, species),
    {
      headers: { Accept: "text/html" },
    },
    deadline,
  )
  if (!response.ok) {
    return response
  }
  const members = parseMtraceLotMembers(response.source, historyNumber, species)
  if (members === null) {
    return { ok: false, error: { kind: "malformed_response" } }
  }

  let earliest: Temporal.PlainDate | null = null
  for (let index = 0; index < members.length; index += LOT_MEMBER_BATCH_SIZE) {
    const batch = members.slice(index, index + LOT_MEMBER_BATCH_SIZE)
    const results = await Promise.all(
      batch.map((member) => lookupMtraceIndividual(fetcher, member, species, deadline)),
    )
    for (const result of results) {
      if (!result.ok) {
        return result
      }
      if (
        earliest === null ||
        Temporal.PlainDate.compare(result.slaughterPeriod.startDate, earliest) < 0
      ) {
        earliest = result.slaughterPeriod.startDate
      }
    }
  }
  return earliest === null
    ? { ok: false, error: { kind: "malformed_response" } }
    : { ok: true, slaughterPeriod: { endDate: null, startDate: earliest } }
}

function isEmptyRecord(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 0
  )
}
