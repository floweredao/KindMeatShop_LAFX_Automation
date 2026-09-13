import { createHash } from "node:crypto"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import { type LabelFile, maximumLabelFileBytes } from "./label-inventory.ts"
import { readLafxStringAt, readLafxStrings, readLafxUInt32 } from "./lafx-binary.ts"
import { inspectLafx } from "./lafx-inspection.ts"

export type PrintedDuration = {
  readonly unit: "days" | "months"
  readonly value: number
}

export type PrintedDurationFailureReason =
  | "printed_duration_missing"
  | "printed_duration_malformed"
  | "printed_duration_conflict"

export type PrintedDurationResult =
  | { readonly ok: true; readonly duration: PrintedDuration }
  | { readonly ok: false; readonly reason: PrintedDurationFailureReason | "invalid_source" }

const MAXIMUM_STRING_RECORDS = 10_000
// Only the explicit manufacturing-relative grammar printed in the source corpus is supported.
const DURATION_PATTERN = /^(?:소비기한|유통기한):제조일로부터([1-9]\d{0,2})(개월|일)(?:이내)?$/u

export function readPrintedDuration(input: Uint8Array): PrintedDurationResult {
  if (!inspectLafx(input).ok) return { ok: false, reason: "invalid_source" }
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  const strings = readLafxStrings(bytes, MAXIMUM_STRING_RECORDS)
  if (strings === null) return { ok: false, reason: "invalid_source" }
  let duration: PrintedDuration | null = null
  for (const name of strings) {
    if (
      name.offset < 320 ||
      readLafxUInt32(bytes, name.offset - 8) !== 2 ||
      readLafxUInt32(bytes, name.offset - 4) !== 3 ||
      !/^(?:multiline text|text)\d+$/u.test(name.value)
    )
      continue
    const content = readLafxStringAt(bytes, name.endOffset)
    if (content === null) return { ok: false, reason: "invalid_source" }
    for (const line of content.value.normalize("NFKC").split(/[\r\n]+/u)) {
      const text = line.replace(/\s+/gu, "")
      // Standalone date headings do not declare a duration. Unknown manufacturing-relative
      // declarations (including the corpus's 소기한 typo) must not become a fallback.
      if (!text.includes("기한") && !text.includes("제조일로부터")) continue
      if (text === "소비기한" || text === "유통기한") continue
      const match = text.match(DURATION_PATTERN)
      const amount = match?.[1]
      const unit = match?.[2]
      if (amount === undefined || unit === undefined) {
        return { ok: false, reason: "printed_duration_malformed" }
      }
      const parsed: PrintedDuration = {
        unit: unit === "개월" ? "months" : "days",
        value: Number(amount),
      }
      if (duration !== null && (duration.unit !== parsed.unit || duration.value !== parsed.value)) {
        return { ok: false, reason: "printed_duration_conflict" }
      }
      duration = parsed
    }
  }
  return duration === null
    ? { ok: false, reason: "printed_duration_missing" }
    : { ok: true, duration }
}

export async function readLabelPrintedDuration(
  label: LabelFile,
): Promise<PrintedDurationResult | { readonly ok: false; readonly reason: "source_changed" }> {
  const source = await readRegularFileWithinLimit(label.absolutePath, maximumLabelFileBytes)
  if (
    !source.ok ||
    source.bytes.byteLength !== label.size ||
    createHash("sha256").update(source.bytes).digest("hex") !== label.sha256
  )
    return { ok: false, reason: "source_changed" }
  return readPrintedDuration(source.bytes)
}
