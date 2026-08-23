import type { Temporal } from "@js-temporal/polyfill"
import { z } from "zod"
import type { LafxStringRecord } from "./lafx-binary.ts"
import { locateLafxDateFields, locateLafxEditableFields } from "./lafx-editable-fields.ts"
import type { LafxInspectionErrorReason } from "./lafx-inspection.ts"
import { inspectLafx } from "./lafx-inspection.ts"

const HistoryNumberSchema = z
  .string()
  .trim()
  .min(1)
  .regex(/^[A-Za-z0-9-]+$/u)

export type LafxEditField = "historyNumber" | "manufacturingDate" | "practicalExpiry"

export type LafxEditableValues = {
  readonly historyNumber: string
  readonly manufacturingDate: Temporal.PlainDate
  readonly practicalExpiry: Temporal.PlainDate
}

export type LafxDateValues = {
  readonly manufacturingDate: Temporal.PlainDate
  readonly practicalExpiry: Temporal.PlainDate
}

export type LafxEditSpan = {
  readonly field: LafxEditField
  readonly nextValue: string
  readonly outputEnd: number
  readonly outputStart: number
  readonly previousValue: string
  readonly sourceEnd: number
  readonly sourceStart: number
}

export type LafxCopyEditResult =
  | { readonly bytes: Buffer; readonly edits: readonly LafxEditSpan[]; readonly ok: true }
  | {
      readonly inspectionReason: LafxInspectionErrorReason
      readonly ok: false
      readonly reason: "invalid_source"
    }
  | {
      readonly ok: false
      readonly reason:
        | "editable_fields_not_unique"
        | "invalid_history_number"
        | "post_edit_validation_failed"
        | "value_too_long"
    }

type PendingEdit = {
  readonly field: LafxEditField
  readonly nextValue: string
  readonly record: LafxStringRecord
}

type PreparedEdit = {
  readonly bytes: Buffer
  readonly edit: PendingEdit
}

function formatDate(date: Temporal.PlainDate): string {
  return `${date.year.toString().padStart(4, "0")}.${date.month
    .toString()
    .padStart(2, "0")}.${date.day.toString().padStart(2, "0")}`
}

function encodeStringRecord(value: string): Buffer | null {
  const content = Buffer.from(value, "utf16le")
  const codeUnitCount = content.byteLength / 2
  if (codeUnitCount > 0xff) {
    return null
  }
  const record = Buffer.alloc(4 + content.byteLength)
  record.writeUInt8(0xff, 0)
  record.writeUInt8(0xfe, 1)
  record.writeUInt8(0xff, 2)
  record.writeUInt8(codeUnitCount, 3)
  content.copy(record, 4)
  return record
}

function editLafxFields(
  source: Uint8Array,
  values: LafxDateValues,
  historyNumberValue: string | null,
): LafxCopyEditResult {
  const inspection = inspectLafx(source)
  if (!inspection.ok) {
    return {
      inspectionReason: inspection.reason,
      ok: false,
      reason: "invalid_source",
    }
  }
  const historyNumber =
    historyNumberValue === null ? null : HistoryNumberSchema.safeParse(historyNumberValue)
  if (historyNumber !== null && !historyNumber.success) {
    return { ok: false, reason: "invalid_history_number" }
  }
  const sourceBytes = Buffer.from(source.buffer, source.byteOffset, source.byteLength)
  const editableFields = historyNumber === null ? null : locateLafxEditableFields(sourceBytes)
  const dateFields = editableFields ?? locateLafxDateFields(sourceBytes)
  if (dateFields === null || (historyNumber !== null && editableFields === null)) {
    return { ok: false, reason: "editable_fields_not_unique" }
  }
  const pending: PendingEdit[] = [
    {
      field: "manufacturingDate",
      nextValue: formatDate(values.manufacturingDate),
      record: dateFields.manufacturingDate.content,
    },
    {
      field: "practicalExpiry",
      nextValue: formatDate(values.practicalExpiry),
      record: dateFields.practicalExpiry.content,
    },
  ]
  let renderedHistoryNumber: string | null = null
  if (historyNumber !== null && editableFields !== null) {
    const historyHeading = editableFields.historyNumber.content.value.match(
      /^(이력번호(?:\(묶음번호\))?\s*:\s*)/u,
    )?.[1]
    if (historyHeading === undefined) {
      return { ok: false, reason: "editable_fields_not_unique" }
    }
    renderedHistoryNumber = `${historyHeading}${historyNumber.data}`
    pending.push({
      field: "historyNumber",
      nextValue: renderedHistoryNumber,
      record: editableFields.historyNumber.content,
    })
  }
  const replacements: PreparedEdit[] = []
  for (const edit of pending) {
    const bytes = encodeStringRecord(edit.nextValue)
    if (bytes === null) {
      return { ok: false, reason: "value_too_long" }
    }
    replacements.push({ bytes, edit })
  }
  const chunks: Buffer[] = []
  const edits: LafxEditSpan[] = []
  let sourceCursor = 0
  let outputCursor = 0
  for (const replacement of replacements.toSorted(
    (left, right) => left.edit.record.offset - right.edit.record.offset,
  )) {
    const untouched = sourceBytes.subarray(sourceCursor, replacement.edit.record.offset)
    chunks.push(untouched, replacement.bytes)
    outputCursor += untouched.byteLength
    edits.push({
      field: replacement.edit.field,
      nextValue: replacement.edit.nextValue,
      outputEnd: outputCursor + replacement.bytes.byteLength,
      outputStart: outputCursor,
      previousValue: replacement.edit.record.value,
      sourceEnd: replacement.edit.record.endOffset,
      sourceStart: replacement.edit.record.offset,
    })
    outputCursor += replacement.bytes.byteLength
    sourceCursor = replacement.edit.record.endOffset
  }
  chunks.push(sourceBytes.subarray(sourceCursor))
  const bytes = Buffer.concat(chunks)
  const outputInspection = inspectLafx(bytes)
  const outputEditableFields =
    outputInspection.ok && historyNumber !== null ? locateLafxEditableFields(bytes) : null
  const outputDateFields = outputInspection.ok
    ? (outputEditableFields ?? locateLafxDateFields(bytes))
    : null
  if (
    outputDateFields === null ||
    outputDateFields.manufacturingDate.content.value !== formatDate(values.manufacturingDate) ||
    outputDateFields.practicalExpiry.content.value !== formatDate(values.practicalExpiry) ||
    (historyNumber !== null &&
      (outputEditableFields === null ||
        outputEditableFields.historyNumber.content.value !== renderedHistoryNumber))
  ) {
    return { ok: false, reason: "post_edit_validation_failed" }
  }
  return { bytes, edits, ok: true }
}

export function editLafxCopy(source: Uint8Array, values: LafxEditableValues): LafxCopyEditResult {
  return editLafxFields(source, values, values.historyNumber)
}

export function editLafxDates(source: Uint8Array, values: LafxDateValues): LafxCopyEditResult {
  return editLafxFields(source, values, null)
}
