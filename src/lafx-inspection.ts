import type { LafxBounds } from "./lafx-binary.ts"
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

type LafxEntityKind = "line" | "multilineText" | "picture" | "rectangle" | "text"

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
  for (const entity of entities) {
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
    if (kind === "picture") {
      pictureCount += 1
    }
  }
  return pictureCount <= images
    ? { entityCount: entities.length, ok: true }
    : { ok: false, reason: "missing_image_data" }
}
