import { Temporal } from "@js-temporal/polyfill"
import type { HistoryNumber } from "./inventory-table.ts"
import { parseHistoryNumber } from "./inventory-table.ts"
import type { LafxBounds, LafxStringRecord } from "./lafx-binary.ts"
import { readLafxBounds, readLafxStringAt, readLafxStrings, readLafxUInt32 } from "./lafx-binary.ts"

const MAXIMUM_STRING_RECORDS = 10_000
/** Layout points an edge of an approved legacy object may move after manual editing. */
const LEGACY_LAYOUT_TOLERANCE = 8
/** A date box may overlap its heading by this many points after being dragged up. */
const HEADING_OVERLAP_TOLERANCE = 4
const HISTORY_NUMBER_HEADING_PATTERN = /^이력번호(?:\(묶음번호\))?\s*:/u
const HISTORY_NUMBER_PATTERN = /^이력번호(?:\(묶음번호\))?\s*:\s*([A-Za-z0-9-]+)\s*$/u
const PRACTICAL_EXPIRY_HEADINGS = new Set([
  "소비기한",
  "소비년,월,일",
  "소비,월,일",
  "유효년,월,일",
])

type LafxTextEntity = {
  readonly bounds: LafxBounds
  readonly content: LafxStringRecord
  readonly name: string
}

export type LafxDateFields = {
  readonly manufacturingDate: LafxTextEntity
  readonly practicalExpiry: LafxTextEntity
}

export type LafxEditableFields = LafxDateFields & {
  readonly historyNumber: LafxTextEntity
}

function normalizedTitle(value: string): string {
  return value.normalize("NFKC").replace(/\s+/gu, "")
}

function readTextEntities(bytes: Buffer): readonly LafxTextEntity[] | null {
  const strings = readLafxStrings(bytes, MAXIMUM_STRING_RECORDS)
  if (strings === null) {
    return null
  }
  const entities: LafxTextEntity[] = []
  for (const name of strings) {
    if (
      name.offset < 320 ||
      readLafxUInt32(bytes, name.offset - 8) !== 2 ||
      readLafxUInt32(bytes, name.offset - 4) !== 3 ||
      !/^(?:multiline text|text)\d+$/u.test(name.value)
    ) {
      continue
    }
    const content = readLafxStringAt(bytes, name.endOffset)
    if (content === null) {
      return null
    }
    const bounds = readLafxBounds(bytes, content.endOffset + 9)
    if (bounds === null) {
      return null
    }
    entities.push({ bounds, content, name: name.value })
  }
  return entities
}

function uniqueEntity(
  entities: readonly LafxTextEntity[],
  predicate: (entity: LafxTextEntity) => boolean,
): LafxTextEntity | null {
  const matches = entities.filter(predicate)
  return matches.length === 1 ? (matches.at(0) ?? null) : null
}

function dateBelowHeading(
  dates: readonly LafxTextEntity[],
  heading: LafxTextEntity,
): LafxTextEntity | null {
  return uniqueEntity(dates, (date) => {
    const verticalGap = date.bounds.top - heading.bounds.bottom
    const horizontalOverlap =
      Math.min(date.bounds.right, heading.bounds.right) -
      Math.max(date.bounds.left, heading.bounds.left)
    return verticalGap >= -HEADING_OVERLAP_TOLERANCE && verticalGap <= 40 && horizontalOverlap > 0
  })
}

function canonicalDate(value: string): boolean {
  if (!/^\d{4}\.\d{2}\.\d{2}$/u.test(value)) return false
  try {
    Temporal.PlainDate.from(value.replaceAll(".", "-"))
    return true
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
}

/**
 * Approved heading-free legacy layout. Never infer slots from date order alone. Object names
 * and order stay exact; each edge may move by a few points because staff retyping a date in
 * Label Artist-II nudges or resizes boxes.
 */
function legacyDateFields(entities: readonly LafxTextEntity[]): LafxDateFields | null {
  const layout: readonly (readonly [string, number, number, number, number])[] = [
    ["text01", 30, 248, 97, 259],
    ["text02", 133, 248, 196, 259],
    ["text03", 9, 39, 211, 57],
    ["text04", 161, 282, 205, 297],
    ["multiline text01", 5, 61, 233, 137],
    ["multiline text02", 5, 155, 217, 208],
    ["text06", 6, 230, 179, 238],
    ["text07", 10, 140, 153, 150],
    ["text08", 7, 217, 213, 223],
  ]
  if (
    entities.length !== layout.length ||
    !entities.every((entity, index) => {
      const expected = layout[index]
      if (expected === undefined || entity.name !== expected[0]) return false
      const { left, top, right, bottom } = entity.bounds
      const [, ...edges] = expected
      return [left, top, right, bottom].every(
        (edge, edgeIndex) =>
          Math.abs(edge - (edges[edgeIndex] ?? Number.NaN)) <= LEGACY_LAYOUT_TOLERANCE,
      )
    })
  )
    return null
  const manufacturingDate = entities[0]
  const practicalExpiry = entities[1]
  if (
    manufacturingDate === undefined ||
    practicalExpiry === undefined ||
    (manufacturingDate.content.value !== "2022..07.12" &&
      !canonicalDate(manufacturingDate.content.value)) ||
    !canonicalDate(practicalExpiry.content.value) ||
    // Extra date-like content or headings make the legacy interpretation ambiguous.
    entities
      .slice(2)
      .some(
        (entity) =>
          /\d{4}[.,]/u.test(entity.content.value) ||
          /년.*월.*일|소비기한/u.test(normalizedTitle(entity.content.value)),
      )
  )
    return null
  return { manufacturingDate, practicalExpiry }
}

function locateDateFields(entities: readonly LafxTextEntity[]): LafxDateFields | null {
  const manufacturingHeading = uniqueEntity(
    entities,
    (entity) =>
      normalizedTitle(entity.content.value) === "가공(포장)년,월,일" ||
      normalizedTitle(entity.content.value) === "가공년,월,일",
  )
  const practicalHeading = uniqueEntity(entities, (entity) =>
    PRACTICAL_EXPIRY_HEADINGS.has(normalizedTitle(entity.content.value)),
  )
  if (manufacturingHeading === null || practicalHeading === null) {
    return legacyDateFields(entities)
  }
  const dates = entities.filter((entity) => /^\d{4}[.,]\d{2}[.,]\d{2}$/u.test(entity.content.value))
  const manufacturingDate = dateBelowHeading(dates, manufacturingHeading)
  const practicalExpiry = dateBelowHeading(dates, practicalHeading)
  if (
    manufacturingDate === null ||
    practicalExpiry === null ||
    manufacturingDate.content.offset === practicalExpiry.content.offset
  ) {
    return null
  }
  return { manufacturingDate, practicalExpiry }
}

export function locateLafxDateFields(bytes: Buffer): LafxDateFields | null {
  const entities = readTextEntities(bytes)
  return entities === null ? null : locateDateFields(entities)
}

export function locateLafxHistoryNumber(bytes: Buffer): HistoryNumber | null {
  const entities = readTextEntities(bytes)
  if (entities === null) {
    return null
  }
  const historyEntity = uniqueEntity(entities, (entity) =>
    HISTORY_NUMBER_HEADING_PATTERN.test(entity.content.value),
  )
  if (historyEntity === null) {
    return null
  }
  const match = historyEntity.content.value.match(HISTORY_NUMBER_PATTERN)
  return parseHistoryNumber(match?.[1] ?? null)
}

export function locateLafxEditableFields(bytes: Buffer): LafxEditableFields | null {
  const entities = readTextEntities(bytes)
  if (entities === null) {
    return null
  }
  const dateFields = locateDateFields(entities)
  const historyNumber = uniqueEntity(entities, (entity) =>
    HISTORY_NUMBER_HEADING_PATTERN.test(entity.content.value),
  )
  return dateFields === null || historyNumber === null ? null : { ...dateFields, historyNumber }
}
