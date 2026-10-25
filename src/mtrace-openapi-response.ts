import { Temporal } from "@js-temporal/polyfill"
import type { MeatWatchLookupError, MeatWatchLookupResult } from "./meatwatch-gateway.ts"

const MAXIMUM_API_ITEMS = 100

type ContractResult<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly error: MeatWatchLookupError; readonly ok: false }

export function parseMtraceOpenApiSlaughter(
  source: string,
  requestedHistoryNumber: string,
  species: "cattle" | "pig",
): MeatWatchLookupResult {
  const status = parseResponseStatus(source)
  if (!status.ok) return status

  const items = elementBlocks(source, "item")
  if (items.length === 0 || items.length > MAXIMUM_API_ITEMS) {
    return { ok: false, error: { kind: "malformed_response" } }
  }

  const dates: Temporal.PlainDate[] = []
  for (const item of items) {
    const expectedIdentifiers = elementTexts(item, species === "cattle" ? "cattleNo" : "pigNo")
    const oppositeIdentifiers = elementTexts(item, species === "cattle" ? "pigNo" : "cattleNo")
    const dateTexts = elementTexts(item, "butcheryYmd")
    const infoTypes = elementTexts(item, "infoType")
    const traceNoTypes = elementTexts(item, "traceNoType")
    const echoedIdentity =
      expectedIdentifiers.length === 1 &&
      normalizeHistoryNumber(expectedIdentifiers[0] ?? "") === requestedHistoryNumber
    const typedSlaughter =
      expectedIdentifiers.length === 0 &&
      infoTypes.length === 1 &&
      infoTypes[0] === "3" &&
      traceNoTypes.length === 1 &&
      traceNoTypes[0] === (species === "cattle" ? "CATTLE|CATTLE_NO" : "PIG|PIG_NO")
    if (
      (!echoedIdentity && !typedSlaughter) ||
      oppositeIdentifiers.length !== 0 ||
      dateTexts.length !== 1
    ) {
      return { ok: false, error: { kind: "malformed_response" } }
    }
    const date = parseCompactDate(dateTexts[0] ?? "")
    if (date === null) {
      return { ok: false, error: { kind: "malformed_response" } }
    }
    dates.push(date)
  }

  const earliest = dates.reduce((current, candidate) =>
    Temporal.PlainDate.compare(candidate, current) < 0 ? candidate : current,
  )
  return { ok: true, slaughterPeriod: { endDate: null, startDate: earliest } }
}

export function parseMtraceOpenApiLotMembers(
  source: string,
  requestedLotNumber: string,
  species: "cattle" | "pig",
): ContractResult<readonly string[]> {
  const status = parseResponseStatus(source)
  if (!status.ok) return status

  const items = elementBlocks(source, "item")
  // Mtrace answers an unregistered lot with resultCode 00 and an explicitly empty item list.
  if (items.length === 0 && /<items\s*\/>|<items>\s*<\/items>/u.test(source)) {
    return { ok: false, error: { kind: "unknown_record" } }
  }
  if (items.length === 0 || items.length > MAXIMUM_API_ITEMS) {
    return { ok: false, error: { kind: "malformed_response" } }
  }

  const members: string[] = []
  for (const item of items) {
    const lotNumbers = elementTexts(item, "lotNo").map(normalizeHistoryNumber)
    const cattleNumbers = elementTexts(item, "cattleNo").map(normalizeHistoryNumber)
    const pigNumbers = elementTexts(item, "pigNo").map(normalizeHistoryNumber)
    const expectedMembers = species === "cattle" ? cattleNumbers : pigNumbers
    const oppositeMembers = species === "cattle" ? pigNumbers : cattleNumbers
    const infoTypes = elementTexts(item, "infoType")
    const traceNoTypes = elementTexts(item, "traceNoType")
    const echoedLot = lotNumbers.length === 1 && lotNumbers[0] === requestedLotNumber
    const typedLot =
      !/<lotNo(?:\s|\/?>)/u.test(item) &&
      infoTypes.length === 1 &&
      infoTypes[0] === "9" &&
      traceNoTypes.length === 1 &&
      traceNoTypes[0] === (species === "cattle" ? "CATTLE|LOT_NO" : "PIG|LOT_NO")
    if (
      (!echoedLot && !typedLot) ||
      expectedMembers.length !== 1 ||
      oppositeMembers.length !== 0 ||
      !isIndividualHistoryNumber(expectedMembers[0] ?? "", species)
    ) {
      return { ok: false, error: { kind: "malformed_response" } }
    }
    members.push(expectedMembers[0] ?? "")
  }

  return new Set(members).size === members.length
    ? { ok: true, value: members }
    : { ok: false, error: { kind: "malformed_response" } }
}

function parseResponseStatus(source: string): ContractResult<true> {
  if (/<!DOCTYPE|<!ENTITY/iu.test(source)) {
    return { ok: false, error: { kind: "malformed_response" } }
  }
  const resultCodes = elementTexts(source, "resultCode")
  if (resultCodes.length !== 1) {
    const credentialMessages = [
      ...elementTexts(source, "errMsg"),
      ...elementTexts(source, "returnAuthMsg"),
    ]
    return credentialMessages.some(isCredentialError)
      ? { ok: false, error: { kind: "unavailable", reason: "approval_pending" } }
      : { ok: false, error: { kind: "malformed_response" } }
  }

  const resultCode = resultCodes[0]
  const totalCounts = elementTexts(source, "totalCount")
  if (totalCounts.length > 1) {
    return { ok: false, error: { kind: "malformed_response" } }
  }
  if (resultCode === "03" || (totalCounts.length === 1 && totalCounts[0] === "0")) {
    return { ok: false, error: { kind: "unknown_record" } }
  }
  if (resultCode === "00") return { ok: true, value: true }
  const resultMessages = elementTexts(source, "resultMsg")
  if (
    resultCode === "99" &&
    resultMessages.length === 1 &&
    resultMessages[0] === "등록되지 않은 서비스키"
  ) {
    return { ok: false, error: { kind: "unavailable", reason: "approval_pending" } }
  }
  if (["20", "30", "31", "32"].includes(resultCode ?? "")) {
    return { ok: false, error: { kind: "unavailable", reason: "approval_pending" } }
  }
  if (resultCode === "05") {
    return { ok: false, error: { kind: "timeout" } }
  }
  return { ok: false, error: { kind: "malformed_response" } }
}

function elementBlocks(source: string, name: string): readonly string[] {
  const opening = `<${name}>`
  const closing = `</${name}>`
  const blocks: string[] = []
  let cursor = 0
  while (cursor < source.length) {
    const start = source.indexOf(opening, cursor)
    if (start === -1) break
    const contentStart = start + opening.length
    const end = source.indexOf(closing, contentStart)
    const nested = source.indexOf(opening, contentStart)
    if (end === -1 || (nested !== -1 && nested < end)) return []
    blocks.push(source.slice(contentStart, end))
    cursor = end + closing.length
  }
  return blocks
}

function elementTexts(source: string, name: string): readonly string[] {
  return elementBlocks(source, name).flatMap((value) => {
    const trimmed = value.trim()
    return trimmed.length > 0 && !trimmed.includes("<") && !trimmed.includes(">") ? [trimmed] : []
  })
}

function parseCompactDate(value: string): Temporal.PlainDate | null {
  if (!/^\d{8}$/u.test(value)) return null
  try {
    return Temporal.PlainDate.from(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`)
  } catch {
    return null
  }
}

function isCredentialError(value: string): boolean {
  return /SERVICE_(?:ACCESS_DENIED|KEY_IS_NOT_REGISTERED|KEY_IS_EXPIRED)|UNREGISTERED_IP/iu.test(
    value,
  )
}

function isIndividualHistoryNumber(value: string, species: "cattle" | "pig"): boolean {
  return new RegExp(`^${species === "cattle" ? "0" : "1"}\\d{11}$`, "u").test(value)
}

function normalizeHistoryNumber(value: string): string {
  return value
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^A-Z0-9]/gu, "")
}
