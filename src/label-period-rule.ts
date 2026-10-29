import { createHash } from "node:crypto"
import { Temporal } from "@js-temporal/polyfill"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import { type PeriodEnd, printedPeriodEnd } from "./expiry-policy.ts"
import { type LabelFile, maximumLabelFileBytes } from "./label-inventory.ts"
import { locateLafxDateFields } from "./lafx-editable-fields.ts"
import {
  type PrintedDuration,
  type PrintedDurationResult,
  readPrintedDuration,
} from "./printed-duration.ts"

export type LabelPeriodRule = {
  readonly duration: PrintedDuration
  /** Null when the printed dates fit neither period end, or fit both. */
  readonly periodEnd: PeriodEnd | null
}

const PRINTED_DATE = /^(\d{4})[.,](\d{1,2})[.,](\d{1,2})$/u

function printedDate(value: string): Temporal.PlainDate | null {
  const [, year, month, day] = PRINTED_DATE.exec(value.trim()) ?? []
  if (year === undefined || month === undefined || day === undefined) return null
  try {
    return Temporal.PlainDate.from(
      { year: Number(year), month: Number(month), day: Number(day) },
      { overflow: "reject" },
    )
  } catch {
    return null
  }
}

function periodRuleOf(bytes: Uint8Array, duration: PrintedDuration): LabelPeriodRule {
  const fields = locateLafxDateFields(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  const start = fields === null ? null : printedDate(fields.manufacturingDate.content.value)
  const expiry = fields === null ? null : printedDate(fields.practicalExpiry.content.value)
  if (start === null || expiry === null) return { duration, periodEnd: null }
  const matches = (["day_before", "same_day"] as const).filter((rule) =>
    printedPeriodEnd(start, duration, rule).equals(expiry),
  )
  const [only] = matches
  return { duration, periodEnd: matches.length === 1 && only !== undefined ? only : null }
}

/** The period end a label already prints, read from its packaging and expiry dates. */
export function inferLabelPeriodEnd(bytes: Uint8Array): LabelPeriodRule | null {
  const printed = readPrintedDuration(bytes)
  return printed.ok ? periodRuleOf(bytes, printed.duration) : null
}

export async function readLabelExpiryTerms(
  label: LabelFile,
): Promise<
  | Exclude<PrintedDurationResult, { readonly ok: true }>
  | { readonly ok: false; readonly reason: "source_changed" }
  | ({ readonly ok: true } & LabelPeriodRule)
> {
  const source = await readRegularFileWithinLimit(label.absolutePath, maximumLabelFileBytes)
  if (
    !source.ok ||
    source.bytes.byteLength !== label.size ||
    createHash("sha256").update(source.bytes).digest("hex") !== label.sha256
  )
    return { ok: false, reason: "source_changed" }
  const printed = readPrintedDuration(source.bytes)
  if (printed.ok) return { ok: true, ...periodRuleOf(source.bytes, printed.duration) }
  if (printed.reason === "invalid_source") return printed
  return printedDateGap(source.bytes) ?? printed
}

/**
 * Without a readable "제조일로부터 N일/개월" line the label keeps the gap it already prints
 * between its packaging and expiry dates (2026-10-29 owner decision). The slaughter-date
 * maximum still caps the result.
 */
function printedDateGap(bytes: Uint8Array): ({ readonly ok: true } & LabelPeriodRule) | null {
  const fields = locateLafxDateFields(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  const start = fields === null ? null : printedDate(fields.manufacturingDate.content.value)
  const expiry = fields === null ? null : printedDate(fields.practicalExpiry.content.value)
  if (start === null || expiry === null) return null
  const days = start.until(expiry, { largestUnit: "day" }).days
  return days > 0
    ? { ok: true, duration: { unit: "days", value: days }, periodEnd: "same_day" }
    : null
}
