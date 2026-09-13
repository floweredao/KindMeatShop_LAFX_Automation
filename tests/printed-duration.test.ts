import { describe, expect, test } from "bun:test"
import { Temporal } from "@js-temporal/polyfill"
import { classifyExpiry } from "../src/expiry-policy.ts"
import { readPrintedDuration } from "../src/printed-duration.ts"
import { makeLafxTestFixture } from "./lafx-test-fixture.ts"

describe("readPrintedDuration", () => {
  for (const [text, duration] of [
    ["소비기한:제조일로부터 7일 이내", { unit: "days", value: 7 }],
    ["소비 기한 : 제조일로부터 4개월", { unit: "months", value: 4 }],
    ["유통기한:제조일로부터 5개월", { unit: "months", value: 5 }],
    ["소비기한:제조일로부터 6개월", { unit: "months", value: 6 }],
    ["유통기한:제조일로부터 12개월", { unit: "months", value: 12 }],
    ["소비기한：제조일로부터 ７일 이내", { unit: "days", value: 7 }],
  ] as const) {
    test(`parses_explicit_${duration.value}_${duration.unit}_${text}`, () => {
      // Given
      const bytes = makeLafxTestFixture(`제품명:가브리살\r\n${text}\r\n보관방법:냉동보관`)
      // When
      const result = readPrintedDuration(bytes)
      // Then
      expect(result).toEqual({ ok: true, duration })
    })
  }

  for (const text of [
    "소비기한:제조일로부터 0일",
    "소비기한:제조일로부터 -7일",
    "소비기한:제조일로부터 1.5개월",
    "소비기한:제조일로부터 1000일",
    "소비기한:제조일로부터 7일 또는 6개월",
    "소비기한:제조일로부터 2년",
    "소비기한:제조일로부터 1주",
    "소비기한:도축일로부터 6개월",
    "소기한:제조일로부터 6개월",
    "소비기한:제조일로부터 7일 이후",
    "소비기한:제조일로부터 7일\r\n유통기한:별도표기",
  ]) {
    test(`rejects_malformed_duration_${text}`, () => {
      // Given
      const bytes = makeLafxTestFixture(text)
      // When
      const result = readPrintedDuration(bytes)
      // Then
      expect(result).toEqual({ ok: false, reason: "printed_duration_malformed" })
    })
  }

  test("missing_duration_does_not_infer_from_storage_temperature_or_date_heading", () => {
    // Given
    const bytes = makeLafxTestFixture("소비 기한\r\n보관방법:-2℃~10℃ 이하 냉장보관")
    // When
    const result = readPrintedDuration(bytes)
    // Then
    expect(result).toEqual({ ok: false, reason: "printed_duration_missing" })
  })

  test("rejects_contradictory_declarations_across_text_entities", () => {
    // Given
    const bytes = Buffer.concat([
      makeLafxTestFixture("소비기한:제조일로부터 7일"),
      makeLafxTestFixture("유통기한:제조일로부터 6개월").subarray(320),
    ])
    // When
    const result = readPrintedDuration(bytes)
    // Then
    expect(result).toEqual({ ok: false, reason: "printed_duration_conflict" })
  })

  test("agrees_when_repeated_declarations_have_identical_duration", () => {
    // Given
    const bytes = makeLafxTestFixture("소비기한:제조일로부터 7일\r\n유통기한:제조일로부터 7일 이내")
    // When
    const result = readPrintedDuration(bytes)
    // Then
    expect(result).toEqual({ ok: true, duration: { unit: "days", value: 7 } })
  })

  test("rejects_invalid_binary_without_scanning_arbitrary_utf16_bytes", () => {
    // Given
    const bytes = Buffer.from("소비기한:제조일로부터 7일", "utf16le")
    // When
    const result = readPrintedDuration(bytes)
    // Then
    expect(result).toEqual({ ok: false, reason: "invalid_source" })
  })
})

for (const [months, date, expected] of [
  [4, "2026-10-31", "2027-02-28"],
  [5, "2026-09-30", "2027-02-28"],
  [6, "2023-08-31", "2024-02-29"],
  [12, "2024-02-29", "2025-02-28"],
] as const) {
  test(`printed_${months}_months_use_calendar_addition_at_${date}`, () => {
    // Given
    const printed = readPrintedDuration(makeLafxTestFixture(`소비기한:제조일로부터 ${months}개월`))
    if (!printed.ok) throw new Error(printed.reason)
    // When
    const decision = classifyExpiry({
      manufacturingDate: Temporal.PlainDate.from(date),
      printedDuration: printed.duration,
      slaughterStartDate: Temporal.PlainDate.from(date).subtract({ days: 30 }),
    })
    // Then
    expect(decision.practicalExpiry.toString()).toBe(expected)
  })
}

test("printed_one_day_preserves_existing_future_only_write_gate", () => {
  // Given
  const manufacturingDate = Temporal.PlainDate.from("2026-09-13")
  // When
  const decision = classifyExpiry({
    manufacturingDate,
    printedDuration: { unit: "days", value: 1 },
    slaughterStartDate: Temporal.PlainDate.from("2026-01-01"),
  })
  // Then
  expect(decision.practicalExpiry.toString()).toBe("2026-09-13")
  expect(decision.writable).toBe(false)
})
