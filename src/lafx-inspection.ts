import type { LafxBounds, LafxStringRecord } from "./lafx-binary.ts"
import {
  countLafxJpegImages,
  readLafxBounds,
  readLafxStringAt,
  readLafxStrings,
  readLafxUInt32,
} from "./lafx-binary.ts"

const MAXIMUM_FILE_SIZE = 64 * 1_024 * 1_024
const MAXIMUM_PAGE_DIMENSION = 1_000
const MAXIMUM_ENTITY_COUNT = 1_000
const MAXIMUM_STRING_RECORDS = 10_000

type LafxEntityKind = "barcode" | "line" | "multilineText" | "picture" | "rectangle" | "text"

export type LafxInspectionErrorReason =
  | "empty_file"
  | "file_too_large"
  | "invalid_entity_bounds"
  | "invalid_page_size"
  | "missing_image_data"
  | "no_supported_entities"
  | "resource_limit_exceeded"
  | "truncated_entity"
  | "unsupported_entity"
  | "unsupported_format"

export type LafxInspectionResult =
  | { readonly entityCount: number; readonly ok: true }
  | { readonly ok: false; readonly reason: LafxInspectionErrorReason }

function entityKind(name: string): LafxEntityKind | null {
  if (/^barcode\d+$/u.test(name)) {
    return "barcode"
  }
  if (/^multiline text\d+$/u.test(name)) {
    return "multilineText"
  }
  if (/^text\d+$/u.test(name)) {
    return "text"
  }
  if (/^picture\d+$/u.test(name)) {
    return "picture"
  }
  if (/^rectangle\d+$/u.test(name)) {
    return "rectangle"
  }
  return /^line\d+$/u.test(name) ? "line" : null
}

function validBounds(bounds: LafxBounds, kind: LafxEntityKind): boolean {
  const coordinates = [bounds.left, bounds.top, bounds.right, bounds.bottom]
  if (!coordinates.every(Number.isFinite)) {
    return false
  }
  const width = bounds.right - bounds.left
  const height = bounds.bottom - bounds.top
  return kind === "line" ? width !== 0 || height !== 0 : width > 0 && height > 0
}

/** Only the observed EAN-13 serialization, not arbitrary barcode/unnamed entities. */
function validBarcode(bytes: Buffer, records: readonly LafxStringRecord[]): boolean {
  const container = records[0]
  const content = container === undefined ? null : readLafxStringAt(bytes, container.endOffset)
  if (content === null || !/^\d{13}$/u.test(content.value)) return false
  const start = content.endOffset
  if (
    readLafxUInt32(bytes, start + 109) !== 16 ||
    readLafxUInt32(bytes, start + 129) !== 13 ||
    readLafxStringAt(bytes, start + 222)?.value !== "Arial" ||
    readLafxStringAt(bytes, start + 295)?.value !== "barcode01" ||
    readLafxUInt32(bytes, start + 341) !== 3 ||
    readLafxUInt32(bytes, start + 345) !== 4 ||
    ![41, 89, 93, 182, 186, 190, 317].every(
      (offset) => readLafxStringAt(bytes, start + offset)?.value === "",
    )
  )
    return false
  const fragments = [
    content.value,
    content.value.slice(0, 1),
    content.value.slice(1, 7),
    content.value.slice(7),
  ]
  let cursor = start + 357
  for (let index = 0; index < 4; index += 1) {
    const name = records[index + 1]
    if (name === undefined || name.offset !== cursor || name.value !== "") return false
    const fragment = readLafxStringAt(bytes, name.endOffset)
    if (fragment === null || fragment.value !== fragments[index]) return false
    const payload = fragment.endOffset
    const bounds = readLafxBounds(bytes, payload + 9)
    if (
      bounds === null ||
      (index === 0
        ? bounds.left !== bounds.right || bounds.top !== bounds.bottom
        : !validBounds(bounds, "text")) ||
      ![41, 89, 93].every((offset) => readLafxStringAt(bytes, payload + offset)?.value === "") ||
      readLafxStringAt(bytes, payload + 145)?.value !== "asc_vector" ||
      readLafxUInt32(bytes, payload + 169) !== 0x41000000 ||
      readLafxStringAt(bytes, payload + 234)?.value !== "text01" ||
      readLafxUInt32(bytes, payload + 250) !== (index === 0 ? 1 : 0) ||
      readLafxUInt32(bytes, payload + 254) !== 0xffffffff ||
      readLafxUInt32(bytes, payload + 258) !== (index === 3 ? 0 : 4)
    )
      return false
    if (
      index === 3 &&
      (readLafxUInt32(bytes, payload + 274) !== 4 ||
        readLafxUInt32(bytes, payload + 298) !== 4 ||
        readLafxUInt32(bytes, payload + 303) !== 1152)
    )
      return false
    cursor = payload + (index === 3 ? 316 : 270)
  }
  // The next top-level header must start exactly after the complete container tail.
  return records[5]?.offset === cursor
}

export function inspectLafx(input: Uint8Array): LafxInspectionResult {
  if (input.byteLength === 0) {
    return { ok: false, reason: "empty_file" }
  }
  if (input.byteLength > MAXIMUM_FILE_SIZE) {
    return { ok: false, reason: "file_too_large" }
  }
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  const strings = readLafxStrings(bytes, MAXIMUM_STRING_RECORDS)
  if (strings === null) {
    return { ok: false, reason: "resource_limit_exceeded" }
  }
  const printer = strings.at(0)
  if (printer === undefined || printer.offset > 16) {
    return { ok: false, reason: "unsupported_format" }
  }
  const headerNumbers = strings
    .filter((record) => record.offset < 320 && record.value.trim().length > 0)
    .map((record) => Number(record.value))
    .filter(Number.isFinite)
  const width = headerNumbers.at(0)
  const height = headerNumbers.at(1)
  if (
    width === undefined ||
    height === undefined ||
    width <= 0 ||
    height <= 0 ||
    width > MAXIMUM_PAGE_DIMENSION ||
    height > MAXIMUM_PAGE_DIMENSION
  ) {
    return { ok: false, reason: "invalid_page_size" }
  }
  const entities = strings.filter(
    (record) =>
      record.offset >= 320 &&
      readLafxUInt32(bytes, record.offset - 8) === 2 &&
      readLafxUInt32(bytes, record.offset - 4) === 3,
  )
  if (entities.length === 0) {
    return { ok: false, reason: "no_supported_entities" }
  }
  if (entities.length > MAXIMUM_ENTITY_COUNT) {
    return { ok: false, reason: "resource_limit_exceeded" }
  }
  const images = countLafxJpegImages(bytes, MAXIMUM_ENTITY_COUNT)
  if (images === null) {
    return { ok: false, reason: "resource_limit_exceeded" }
  }
  let pictureCount = 0
  let entityCount = 0
  for (let index = 0; index < entities.length; index += 1) {
    const entity = entities[index]
    if (entity === undefined) break
    const kind = entityKind(entity.value)
    if (kind === null) {
      return { ok: false, reason: "unsupported_entity" }
    }
    const content = readLafxStringAt(bytes, entity.endOffset)
    if (content === null) {
      return { ok: false, reason: "truncated_entity" }
    }
    const bounds = readLafxBounds(bytes, content.endOffset + 9)
    if (bounds === null) {
      return { ok: false, reason: "truncated_entity" }
    }
    if (!validBounds(bounds, kind)) {
      return { ok: false, reason: "invalid_entity_bounds" }
    }
    if (kind === "barcode") {
      if (!validBarcode(bytes, entities.slice(index, index + 6))) {
        return { ok: false, reason: "unsupported_entity" }
      }
      index += 4
    }
    entityCount += 1
    if (kind === "picture") {
      pictureCount += 1
    }
  }
  return pictureCount <= images
    ? { entityCount, ok: true }
    : { ok: false, reason: "missing_image_data" }
}
