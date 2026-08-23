import { describe, expect, test } from "bun:test"
import { Temporal } from "@js-temporal/polyfill"
import { editLafxCopy, editLafxDates, type LafxEditSpan } from "../src/lafx-copy-editor.ts"
import { inspectLafx } from "../src/lafx-inspection.ts"
import {
  makeDateOnlyEditableLafxTestFixture,
  makeEditableLafxTestFixture,
  makeEditableLafxWithHistoryHeadingFixture,
  makeEditableLafxWithLegacyCommaExpiryFixture,
  makeEditableLafxWithPracticalHeadingFixture,
  makeEditableLafxWithVendorGeometryFixture,
  makeLafxTestFixture,
} from "./lafx-test-fixture.ts"

function bytesOutsideEdits(
  bytes: Buffer,
  edits: readonly LafxEditSpan[],
  boundary: "output" | "source",
): Buffer {
  const ordered = edits.toSorted((left, right) =>
    boundary === "source"
      ? left.sourceStart - right.sourceStart
      : left.outputStart - right.outputStart,
  )
  const chunks: Buffer[] = []
  let cursor = 0
  for (const edit of ordered) {
    const start = boundary === "source" ? edit.sourceStart : edit.outputStart
    const end = boundary === "source" ? edit.sourceEnd : edit.outputEnd
    chunks.push(bytes.subarray(cursor, start))
    cursor = end
  }
  chunks.push(bytes.subarray(cursor))
  return Buffer.concat(chunks)
}

describe("editLafxCopy", () => {
  test("changes_only_history_and_two_visual_date_fields_in_a_copy", () => {
    // Given
    const source = makeEditableLafxTestFixture()
    const sourceBefore = Buffer.from(source)

    // When
    const result = editLafxCopy(source, {
      historyNumber: "915047900063",
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2027-03-01"),
    })

    // Then
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.edits.map((edit) => [edit.field, edit.previousValue, edit.nextValue])).toEqual([
        ["manufacturingDate", "2026.01.07", "2026.09.01"],
        ["practicalExpiry", "2026.07.06", "2027.03.01"],
        ["historyNumber", "이력번호: 951089200145", "이력번호: 915047900063"],
      ])
      expect(inspectLafx(result.bytes)).toEqual({ entityCount: 5, ok: true })
      expect(bytesOutsideEdits(source, result.edits, "source")).toEqual(
        bytesOutsideEdits(result.bytes, result.edits, "output"),
      )
      expect(result.bytes).not.toEqual(source)
    }
    expect(source).toEqual(sourceBefore)
  })

  test("fails_closed_when_visual_targets_are_not_unique", () => {
    // Given
    const source = makeLafxTestFixture("항정살")

    // When
    const result = editLafxCopy(source, {
      historyNumber: "915047900063",
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2027-03-01"),
    })

    // Then
    expect(result).toEqual({ ok: false, reason: "editable_fields_not_unique" })
  })

  test("canonicalizes_legacy_comma_expiry_under_the_correct_heading", () => {
    // Given
    const source = makeEditableLafxWithLegacyCommaExpiryFixture()

    // When
    const result = editLafxCopy(source, {
      historyNumber: "915047900063",
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2027-03-01"),
    })

    // Then
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.edits.find((edit) => edit.field === "practicalExpiry")).toMatchObject({
        nextValue: "2027.03.01",
        previousValue: "2027,02.06",
      })
    }
  })

  test("accepts_the_vendor_valid_year_month_day_heading", () => {
    const result = editLafxCopy(makeEditableLafxWithPracticalHeadingFixture("유효 년,월,일"), {
      historyNumber: "915047900063",
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2027-03-01"),
    })

    expect(result.ok).toBe(true)
  })

  test("accepts_the_vendor_consumption_year_month_day_headings", () => {
    for (const heading of ["소비 년,월,일", "소비,월,일"]) {
      const result = editLafxCopy(makeEditableLafxWithPracticalHeadingFixture(heading), {
        historyNumber: "915047900063",
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        practicalExpiry: Temporal.PlainDate.from("2027-03-01"),
      })

      expect(result.ok).toBe(true)
    }
  })

  test("preserves_the_legacy_history_heading_when_replacing_its_value", () => {
    const result = editLafxCopy(makeEditableLafxWithHistoryHeadingFixture("이력번호(묶음번호)"), {
      historyNumber: "915047900063",
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2027-03-01"),
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.edits.find((edit) => edit.field === "historyNumber")).toMatchObject({
        nextValue: "이력번호(묶음번호):915047900063",
        previousValue: "이력번호(묶음번호):951089200145",
      })
    }
  })

  test("edits_targets_while_preserving_vendor_reverse_lines_and_off_canvas_placeholders", () => {
    // Given
    const source = makeEditableLafxWithVendorGeometryFixture()

    // When
    const result = editLafxCopy(source, {
      historyNumber: "915047900063",
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2027-03-01"),
    })

    // Then
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(inspectLafx(result.bytes)).toEqual({ entityCount: 7, ok: true })
      expect(bytesOutsideEdits(source, result.edits, "source")).toEqual(
        bytesOutsideEdits(result.bytes, result.edits, "output"),
      )
    }
  })

  test("rejects_a_history_number_that_cannot_be_rendered_as_one_field", () => {
    // Given
    const source = makeEditableLafxTestFixture()

    // When
    const result = editLafxCopy(source, {
      historyNumber: "invalid history\nnumber",
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2027-03-01"),
    })

    // Then
    expect(result).toEqual({ ok: false, reason: "invalid_history_number" })
  })
})

describe("editLafxDates", () => {
  test("updates_only_the_two_visual_dates_when_no_history_field_exists", () => {
    const source = makeDateOnlyEditableLafxTestFixture()
    const sourceBefore = Buffer.from(source)

    const result = editLafxDates(source, {
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2027-03-01"),
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.edits.map((edit) => edit.field)).toEqual([
        "manufacturingDate",
        "practicalExpiry",
      ])
      expect(result.edits.every((edit) => edit.field !== "historyNumber")).toBe(true)
      expect(bytesOutsideEdits(source, result.edits, "source")).toEqual(
        bytesOutsideEdits(result.bytes, result.edits, "output"),
      )
    }
    expect(source).toEqual(sourceBefore)
  })

  test("still_fails_closed_when_either_visual_date_is_not_unique", () => {
    const result = editLafxDates(makeLafxTestFixture("가공 년,월,일"), {
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2027-03-01"),
    })

    expect(result).toEqual({ ok: false, reason: "editable_fields_not_unique" })
  })
})
