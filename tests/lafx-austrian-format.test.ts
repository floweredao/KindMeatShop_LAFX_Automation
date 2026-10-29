import { describe, expect, test } from "bun:test"
import { Temporal } from "@js-temporal/polyfill"
import { readLafxStringAt, readLafxStrings } from "../src/lafx-binary.ts"
import { auditLafxBytes } from "../src/lafx-byte-audit.ts"
import { editLafxCopy } from "../src/lafx-copy-editor.ts"
import { locateLafxDateFields } from "../src/lafx-editable-fields.ts"
import { inspectLafx } from "../src/lafx-inspection.ts"
import {
  austrianFixture,
  barcodeFixture,
  lafxString,
  vendorEntity,
} from "./lafx-austrian-fixture.ts"
import { makeEditableLafxTestFixture } from "./lafx-test-fixture.ts"

const values = {
  historyNumber: "123456789012345",
  manufacturingDate: Temporal.PlainDate.from("2026-09-13"),
  practicalExpiry: Temporal.PlainDate.from("2027-03-13"),
}

function replaceString(bytes: Buffer, previous: string, next: string): Buffer {
  const record = readLafxStrings(bytes, 1000)?.find((item) => item.value === previous)
  if (record === undefined) throw new Error("missing fixture string")
  return Buffer.concat([
    bytes.subarray(0, record.offset),
    lafxString(next),
    bytes.subarray(record.endOffset),
  ])
}

function barcodeContent(bytes: Buffer) {
  const name = readLafxStrings(bytes, 1000)?.find((item) => item.value === "barcode02")
  const content = name === undefined ? null : readLafxStringAt(bytes, name.endOffset)
  if (content === null) throw new Error("missing fixture barcode")
  return content
}

describe("bounded Austrian legacy format", () => {
  test("accepts a barcode container without counting its four render records as top-level entities", () => {
    // Given / When / Then
    expect(inspectLafx(austrianFixture())).toEqual({ ok: true, entityCount: 11 })
  })

  test("edits only the approved legacy slots and preserves the complete barcode bytes", () => {
    // Given
    const source = austrianFixture()
    const original = Buffer.from(source)
    // When
    const result = editLafxCopy(source, values)
    // Then
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(source.equals(original)).toBe(true)
    expect(result.edits.map((edit) => [edit.field, edit.nextValue])).toEqual([
      ["manufacturingDate", "2026.09.13"],
      ["practicalExpiry", "2027.03.13"],
      ["historyNumber", "이력번호:123456789012345"],
    ])
    const manifest = auditLafxBytes(source, result.bytes)
    expect(manifest.verdict).toBe("PASS")
    expect(manifest.patches.map((patch) => [patch.entity, patch.field])).toEqual([
      ["text01", "content"],
      ["text02", "content"],
      ["text07", "content"],
    ])
    expect(result.bytes.includes(barcodeFixture())).toBe(true)
    let sourceCursor = 0
    let outputCursor = 0
    for (const edit of result.edits) {
      expect(
        source
          .subarray(sourceCursor, edit.sourceStart)
          .equals(result.bytes.subarray(outputCursor, edit.outputStart)),
      ).toBe(true)
      sourceCursor = edit.sourceEnd
      outputCursor = edit.outputEnd
    }
    expect(source.subarray(sourceCursor).equals(result.bytes.subarray(outputCursor))).toBe(true)
  })

  test.each(["", "unknown01", "barcode99"])("rejects standalone unsupported entity %s", (name) => {
    // Given
    const bytes = Buffer.concat([
      makeEditableLafxTestFixture(),
      vendorEntity(name, "1234567890128", [1, 1, 10, 10]),
    ])
    // When / Then
    expect(inspectLafx(bytes).ok).toBe(false)
  })

  test.each([109, 129, 345])("rejects unsupported barcode settings at %i", (offset) => {
    // Given
    const bytes = austrianFixture()
    bytes.writeUInt32LE(99, barcodeContent(bytes).endOffset + offset)
    // When / Then
    expect(inspectLafx(bytes).ok).toBe(false)
  })

  test("rejects mismatched barcode digit fragments", () => {
    // Given
    const bytes = replaceString(austrianFixture(), "234567", "234568")
    // When / Then
    expect(inspectLafx(bytes).ok).toBe(false)
  })

  test("rejects a named entity masquerading as an embedded render record", () => {
    // Given
    const source = austrianFixture()
    const offset = barcodeContent(source).endOffset + 357
    const bytes = Buffer.concat([
      source.subarray(0, offset),
      lafxString("text99"),
      source.subarray(offset + 4),
    ])
    // When / Then
    expect(inspectLafx(bytes).ok).toBe(false)
  })

  test("rejects every truncated barcode payload even when followed by a valid entity", () => {
    // Given
    const header = makeEditableLafxTestFixture()
    const barcode = barcodeFixture()
    const following = vendorEntity("text08", "safe", [1, 1, 10, 10])
    // When / Then
    for (let end = 30; end < barcode.length; end += 1) {
      const bytes = Buffer.concat([header, barcode.subarray(0, end), following])
      expect(inspectLafx(bytes).ok).toBe(false)
    }
  })

  test.each(["2022...07.12", "2022..7.12", "2022..13.12", "2022..07.13"])(
    "rejects unapproved malformed manufacturing date %s",
    (value) => {
      // Given
      const bytes = replaceString(austrianFixture(), "2022..07.12", value)
      // When / Then
      expect(locateLafxDateFields(bytes)).toBeNull()
    },
  )

  test("rejects the legacy literal in the expiry slot", () => {
    // Given
    const bytes = replaceString(austrianFixture(), "2023.01.08", "2022..07.12")
    // When / Then
    expect(locateLafxDateFields(bytes)).toBeNull()
  })

  test("locates the legacy dates after staff nudged and resized the date boxes", () => {
    // Given
    const bytes = austrianFixture()
    const strings = readLafxStrings(bytes, 1000)
    const manufacturing = strings?.find((item) => item.value === "2022..07.12")
    const expiry = strings?.find((item) => item.value === "2023.01.08")
    if (manufacturing === undefined || expiry === undefined) throw new Error("missing date")
    bytes.writeDoubleLE(33, manufacturing.endOffset + 9)
    bytes.writeDoubleLE(103, manufacturing.endOffset + 9 + 16)
    bytes.writeDoubleLE(244, expiry.endOffset + 9 + 8)
    // When
    const fields = locateLafxDateFields(bytes)
    // Then
    expect(fields?.manufacturingDate.content.value).toBe("2022..07.12")
    expect(fields?.practicalExpiry.content.value).toBe("2023.01.08")
  })

  test("rejects legacy geometry moved beyond a manual nudge", () => {
    // Given
    const bytes = austrianFixture()
    const record = readLafxStrings(bytes, 1000)?.find((item) => item.value === "2022..07.12")
    if (record === undefined) throw new Error("missing date")
    bytes.writeDoubleLE(39, record.endOffset + 9)
    // When / Then
    expect(locateLafxDateFields(bytes)).toBeNull()
  })

  test("rejects an extra competing date record", () => {
    // Given
    const bytes = Buffer.concat([
      austrianFixture(),
      vendorEntity("text99", "2024.01.01", [30, 248, 97, 259]),
    ])
    // When / Then
    expect(locateLafxDateFields(bytes)).toBeNull()
  })
})
