import { createHash } from "node:crypto"
import {
  type LafxStringRecord,
  readLafxStringAt,
  readLafxStrings,
  readLafxUInt32,
} from "./lafx-binary.ts"
import { inspectLafx } from "./lafx-inspection.ts"

type ByteRange = { readonly end: number; readonly start: number }
type Field = {
  readonly entity: string
  readonly field: string
  readonly ordinal: number
  readonly range: ByteRange
}
type Parsed = {
  readonly fields: readonly Field[]
  readonly jpegHashes: readonly string[]
  readonly names: readonly string[]
}

export type LafxByteAuditManifest = {
  readonly candidateSha256: string
  readonly entityNames: readonly string[]
  readonly gaps: readonly {
    readonly candidate: ByteRange
    readonly sha256: string
    readonly source: ByteRange
  }[]
  readonly jpegSha256: readonly string[]
  readonly patches: readonly {
    readonly candidate: ByteRange
    readonly entity: string
    readonly field: string
    readonly ordinal: number
    readonly source: ByteRange
  }[]
  readonly sourceSha256: string
  readonly verdict: "PASS"
}

export function auditLafxBytes(source: Buffer, candidate: Buffer): LafxByteAuditManifest {
  const sourceInspection = inspectLafx(source)
  const candidateInspection = inspectLafx(candidate)
  if (!sourceInspection.ok || !candidateInspection.ok) {
    throw new Error("semanticReparseFailed")
  }
  const original = parse(source)
  const rebuilt = parse(candidate)
  if (
    sourceInspection.entityCount !== candidateInspection.entityCount ||
    JSON.stringify(original.names) !== JSON.stringify(rebuilt.names) ||
    original.fields.length !== rebuilt.fields.length
  ) {
    throw new Error("entityStructureChanged")
  }
  if (JSON.stringify(original.jpegHashes) !== JSON.stringify(rebuilt.jpegHashes)) {
    throw new Error("jpegChanged")
  }

  const gaps = []
  const patches = []
  let sourceCursor = 0
  let candidateCursor = 0
  for (let index = 0; index < original.fields.length; index += 1) {
    const sourceField = original.fields[index]
    const candidateField = rebuilt.fields[index]
    if (
      sourceField === undefined ||
      candidateField === undefined ||
      sourceField.entity !== candidateField.entity ||
      sourceField.field !== candidateField.field ||
      sourceField.ordinal !== candidateField.ordinal
    ) {
      throw new Error("fieldStructureChanged")
    }
    gaps.push(
      equalGap(
        source,
        candidate,
        { start: sourceCursor, end: sourceField.range.start },
        { start: candidateCursor, end: candidateField.range.start },
      ),
    )
    const sourceBytes = source.subarray(sourceField.range.start, sourceField.range.end)
    const candidateBytes = candidate.subarray(candidateField.range.start, candidateField.range.end)
    if (!sourceBytes.equals(candidateBytes)) {
      patches.push({
        candidate: candidateField.range,
        entity: sourceField.entity,
        field: sourceField.field,
        ordinal: sourceField.ordinal,
        source: sourceField.range,
      })
    }
    sourceCursor = sourceField.range.end
    candidateCursor = candidateField.range.end
  }
  gaps.push(
    equalGap(
      source,
      candidate,
      { start: sourceCursor, end: source.length },
      { start: candidateCursor, end: candidate.length },
    ),
  )
  return {
    candidateSha256: sha256(candidate),
    entityNames: original.names,
    gaps,
    jpegSha256: original.jpegHashes,
    patches,
    sourceSha256: sha256(source),
    verdict: "PASS",
  }
}

function parse(bytes: Buffer): Parsed {
  const strings = readLafxStrings(bytes, 10_000)
  if (strings === null) throw new Error("stringLimitExceeded")
  const names = strings.filter(
    (record) =>
      record.offset >= 320 &&
      readLafxUInt32(bytes, record.offset - 8) === 2 &&
      readLafxUInt32(bytes, record.offset - 4) === 3,
  )
  const fields = names.flatMap((name, ordinal) =>
    entityFields(bytes, strings, names, name, ordinal),
  )
  return {
    fields: fields.sort((left, right) => left.range.start - right.range.start),
    jpegHashes: jpegRanges(bytes).map((range) => sha256(bytes.subarray(range.start, range.end))),
    names: names.map((record) => record.value),
  }
}

function entityFields(
  bytes: Buffer,
  strings: readonly LafxStringRecord[],
  names: readonly LafxStringRecord[],
  name: LafxStringRecord,
  ordinal: number,
): Field[] {
  const content = readLafxStringAt(bytes, name.endOffset)
  if (content === null) throw new Error("truncatedContent")
  const boundsStart = content.endOffset + 9
  const fields: Field[] = [
    field(name, ordinal, "content", content.offset, content.endOffset),
    field(name, ordinal, "left", boundsStart, boundsStart + 8),
    field(name, ordinal, "top", boundsStart + 8, boundsStart + 16),
    field(name, ordinal, "right", boundsStart + 16, boundsStart + 24),
    field(name, ordinal, "bottom", boundsStart + 24, boundsStart + 32),
  ]
  if (!/^(?:multiline text|text)\d+$/u.test(name.value)) return fields
  const upperBound = names.at(ordinal + 1)?.offset ?? bytes.length
  const fontCandidates = strings.filter(
    (record) =>
      record.offset >= boundsStart + 32 &&
      record.endOffset + 4 <= upperBound &&
      record.value.length > 0,
  )
  if (fontCandidates.length !== 1) return fields
  const font = fontCandidates[0]
  if (font === undefined) return fields
  fields.push(
    field(name, ordinal, "fontFamily", font.offset, font.endOffset),
    field(name, ordinal, "fontSize", font.endOffset, font.endOffset + 4),
  )
  return fields
}

function field(
  name: LafxStringRecord,
  ordinal: number,
  fieldName: string,
  start: number,
  end: number,
): Field {
  return {
    entity: name.value,
    field: fieldName,
    ordinal,
    range: { start, end },
  }
}

function equalGap(
  source: Buffer,
  candidate: Buffer,
  sourceRange: ByteRange,
  candidateRange: ByteRange,
) {
  const sourceBytes = source.subarray(sourceRange.start, sourceRange.end)
  const candidateBytes = candidate.subarray(candidateRange.start, candidateRange.end)
  if (!sourceBytes.equals(candidateBytes)) throw new Error("untouchedGapChanged")
  return { candidate: candidateRange, sha256: sha256(sourceBytes), source: sourceRange }
}

function jpegRanges(bytes: Buffer): ByteRange[] {
  const ranges: ByteRange[] = []
  let cursor = 0
  while (cursor < bytes.length) {
    const start = bytes.indexOf(Buffer.from([0xff, 0xd8, 0xff]), cursor)
    if (start < 0) break
    const ending = bytes.indexOf(Buffer.from([0xff, 0xd9]), start + 3)
    if (ending < 0) throw new Error("truncatedJpeg")
    ranges.push({ start, end: ending + 2 })
    cursor = ending + 2
  }
  return ranges
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}
