import { Temporal } from "@js-temporal/polyfill"
import { type HtmlContractDocument, parseHtmlContract } from "./html-contract-parser.ts"
import type { MeatWatchLookupResult } from "./meatwatch-gateway.ts"

const MAXIMUM_LOT_MEMBERS = 100
const MTRACE_ORIGIN = "https://www.mtrace.go.kr"

export type MtraceSpecies = "cattle" | "pig"

export function parseMtraceIndividualResponse(
  source: string,
  requestedHistoryNumber: string,
  species: MtraceSpecies,
): MeatWatchLookupResult {
  const document = parseHtmlContract(source)
  if (document === null) {
    return { ok: false, error: { kind: "malformed_response" } }
  }
  const identityId = species === "cattle" ? "srchCattleNo" : "srchPigNo"
  const identities = document.inputs.flatMap((input) =>
    input.id === identityId && input.value !== null ? [normalizeHistoryNumber(input.value)] : [],
  )
  const slaughterDate = singleSlaughterDate(document, species)
  if (
    identities.length !== 1 ||
    identities[0] !== normalizeHistoryNumber(requestedHistoryNumber) ||
    slaughterDate === null
  ) {
    return { ok: false, error: { kind: "malformed_response" } }
  }
  return { ok: true, slaughterPeriod: { endDate: null, startDate: slaughterDate } }
}

export function parseMtraceLotMembers(
  source: string,
  requestedHistoryNumber: string,
  species: MtraceSpecies,
): readonly string[] | null {
  const document = parseHtmlContract(source)
  if (document === null) return null

  const requested = normalizeHistoryNumber(requestedHistoryNumber)
  const identities = [
    ...document.vol1Texts.map(normalizeHistoryNumber),
    ...document.inputs.flatMap((input) =>
      input.id === "srchLotNo" && input.value !== null ? [normalizeHistoryNumber(input.value)] : [],
    ),
  ].filter((value) => value.length > 0)
  if (identities.length === 0 || identities.some((identity) => identity !== requested)) {
    return null
  }

  const cattleMembers: string[] = []
  const pigMembers: string[] = []
  for (const href of document.anchors) {
    const cattleMember = parseCattleMemberHref(href)
    const pigMember = parsePigMemberHref(href)
    if (cattleMember.kind === "malformed" || pigMember.kind === "malformed") return null
    if (cattleMember.kind === "member") cattleMembers.push(cattleMember.value)
    if (pigMember.kind === "member") pigMembers.push(pigMember.value)
  }
  if (cattleMembers.length > 0 && pigMembers.length > 0) return null
  const members = species === "cattle" ? cattleMembers : pigMembers
  const oppositeMembers = species === "cattle" ? pigMembers : cattleMembers
  const uniqueMembers = [...new Set(members)]
  return oppositeMembers.length === 0 &&
    members.length === uniqueMembers.length &&
    uniqueMembers.length > 0 &&
    uniqueMembers.length <= MAXIMUM_LOT_MEMBERS
    ? uniqueMembers
    : null
}

function singleSlaughterDate(
  document: HtmlContractDocument,
  species: MtraceSpecies,
): Temporal.PlainDate | null {
  const expectedCaption = species === "cattle" ? "도축및가공정보" : "도축ㆍ등급정보"
  const dates = document.tables.flatMap((table) => {
    if (normalizeText(table.caption ?? "") !== expectedCaption) return []
    return table.rows.flatMap((row) =>
      row.flatMap((cell, index) => {
        if (cell.kind !== "th" || normalizeText(cell.text) !== "도축일자") return []
        const valueCell = row[index + 1]
        const value = normalizeText(valueCell?.text ?? "")
        return valueCell?.kind === "td" && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? [value] : []
      }),
    )
  })
  if (dates.length !== 1) return null
  try {
    return Temporal.PlainDate.from(dates[0] ?? "")
  } catch {
    return null
  }
}

type MemberHrefResult =
  | { readonly kind: "malformed" }
  | { readonly kind: "member"; readonly value: string }
  | { readonly kind: "other" }

function parseCattleMemberHref(href: string): MemberHrefResult {
  let url: URL
  try {
    url = new URL(href, MTRACE_ORIGIN)
  } catch {
    return href.includes("cattleNoSearch.do") ? { kind: "malformed" } : { kind: "other" }
  }
  if (url.origin !== MTRACE_ORIGIN || url.pathname !== "/mtracesearch/cattleNoSearch.do") {
    return { kind: "other" }
  }
  const values = url.searchParams.getAll("cattleNo")
  return values.length === 1 && /^\d{12}$/u.test(values[0] ?? "")
    ? { kind: "member", value: values[0] ?? "" }
    : { kind: "malformed" }
}

function parsePigMemberHref(href: string): MemberHrefResult {
  if (!href.toLowerCase().startsWith("javascript:newopen")) return { kind: "other" }
  const match = href.match(/^javascript:newopen\('(\d{12})'\);?$/iu)
  return match?.[1] === undefined ? { kind: "malformed" } : { kind: "member", value: match[1] }
}

function normalizeHistoryNumber(value: string): string {
  return value
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^A-Z0-9]/gu, "")
}

function normalizeText(value: string): string {
  return value.replace(/\s+/gu, "")
}
