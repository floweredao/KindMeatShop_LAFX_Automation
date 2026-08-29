import { readBoundedResponseText } from "./bounded-http-response.ts"
import type { MeatWatchFetch, MeatWatchLookupError } from "./meatwatch-gateway.ts"
import type { MtraceSpecies } from "./mtrace-public-response.ts"

const MTRACE_BASE_URL = "https://www.mtrace.go.kr"
const MTRACE_REQUEST_TIMEOUT_MS = 10_000

export const MTRACE_CLASSIFIER_URL = `${MTRACE_BASE_URL}/mtracesearch/mtraceSearchKr.do`

export type MtraceTextResult =
  | { readonly ok: true; readonly source: string }
  | { readonly error: MeatWatchLookupError; readonly ok: false }

export async function requestMtraceText(
  fetcher: MeatWatchFetch,
  url: string,
  init: RequestInit,
  deadline: number,
): Promise<MtraceTextResult> {
  const remaining = deadline - Date.now()
  if (remaining <= 0) {
    return { ok: false, error: { kind: "timeout" } }
  }
  let response: Response
  try {
    response = await fetcher(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(Math.min(MTRACE_REQUEST_TIMEOUT_MS, remaining)),
    })
  } catch (error) {
    return {
      ok: false,
      error: { kind: isAbortError(error) ? "timeout" : "network_failure" },
    }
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

export function normalizeRequestedHistoryNumber(value: string): string {
  return value
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^A-Z0-9]/gu, "")
}

export function individualResultUrl(historyNumber: string, species: MtraceSpecies): string {
  const encoded = encodeURIComponent(historyNumber)
  return species === "cattle"
    ? `${MTRACE_BASE_URL}/mtracesearch/cattleNoSearch.do?btsProgNo=0109008401&btsActionMethod=SELECT&cattleNo=${encoded}`
    : `${MTRACE_BASE_URL}/mtracesearch/pigNoSearch.do?processPlaceCd=&cattleNo=${encoded}`
}

export function lotResultUrl(historyNumber: string, species: MtraceSpecies): string {
  const encoded = encodeURIComponent(historyNumber)
  return species === "cattle"
    ? `${MTRACE_BASE_URL}/mtracesearch/cattleLotNoSearch.do?btsProgNo=0109008201&btsActionMethod=SELECT&lotNo=${encoded}`
    : `${MTRACE_BASE_URL}/mtracesearch/pigLotNoSearch.do?lotNo=${encoded}`
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")
}
