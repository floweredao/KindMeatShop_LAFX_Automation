import { describe, expect, test } from "bun:test"
import { Temporal } from "@js-temporal/polyfill"
import { classifyExpiry, EXPIRY_REPLACEMENT_STATUS, EXPIRY_STATUS } from "../src/expiry-policy.ts"
import type { PrintedDuration } from "../src/printed-duration.ts"

function decisionFor(today: string, maximumExpiry: string) {
  return classifyExpiry({
    manufacturingDate: Temporal.PlainDate.from(today),
    printedDuration: { unit: "months", value: 6 },
    slaughterStartDate: Temporal.PlainDate.from(maximumExpiry).subtract({ years: 2 }),
  })
}

function policyDecision(
  printedDuration: PrintedDuration,
  manufacturingDate: string,
  slaughterStartDate: string,
) {
  return classifyExpiry({
    manufacturingDate: Temporal.PlainDate.from(manufacturingDate),
    printedDuration,
    slaughterStartDate: Temporal.PlainDate.from(slaughterStartDate),
  })
}

describe("classifyExpiry", () => {
  test("printed_seven_days_uses_inclusive_packaging_day_and_slaughter_safety_cap", () => {
    const farFromMaximum = policyDecision({ unit: "days", value: 7 }, "2026-09-01", "2025-05-01")
    const nearMaximum = policyDecision({ unit: "days", value: 7 }, "2026-09-01", "2024-09-12")

    expect(farFromMaximum.practicalExpiry.toString()).toBe("2026-09-07")
    expect(nearMaximum.practicalExpiry.toString()).toBe("2026-09-05")
    expect(farFromMaximum.writable).toBe(true)
    expect(nearMaximum.writable).toBe(true)
  })

  test("printed_months_end_the_day_before_the_corresponding_calendar_day", () => {
    const sixMonths = policyDecision({ unit: "months", value: 6 }, "2026-05-13", "2026-05-01")
    const october = policyDecision({ unit: "months", value: 6 }, "2026-10-02", "2026-09-20")
    const year = policyDecision({ unit: "months", value: 12 }, "2026-03-01", "2026-02-20")

    expect(sixMonths.practicalExpiry.toString()).toBe("2026-11-12")
    expect(october.practicalExpiry.toString()).toBe("2027-04-01")
    expect(year.practicalExpiry.toString()).toBe("2027-02-28")
  })

  test("a_same_day_label_ends_on_the_corresponding_day", () => {
    const days = classifyExpiry({
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      periodEnd: "same_day",
      printedDuration: { unit: "days", value: 7 },
      slaughterStartDate: Temporal.PlainDate.from("2026-08-20"),
    })
    const months = classifyExpiry({
      manufacturingDate: Temporal.PlainDate.from("2026-05-13"),
      periodEnd: "same_day",
      printedDuration: { unit: "months", value: 6 },
      slaughterStartDate: Temporal.PlainDate.from("2026-05-01"),
    })
    const capped = classifyExpiry({
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      periodEnd: "same_day",
      printedDuration: { unit: "days", value: 7 },
      slaughterStartDate: Temporal.PlainDate.from("2024-09-12"),
    })

    expect(days.practicalExpiry.toString()).toBe("2026-09-08")
    expect(months.practicalExpiry.toString()).toBe("2026-11-13")
    expect(capped.practicalExpiry.toString()).toBe("2026-09-05")
  })

  test("manufacturing_before_slaughter_is_rejected", () => {
    const decision = policyDecision({ unit: "months", value: 6 }, "2026-09-01", "2026-09-02")

    expect(decision.rejectionReason).toBe("manufacturing_before_slaughter")
    expect(decision.writable).toBe(false)
  })

  test("flags_the_exact_three_calendar_month_boundary_for_replacement", () => {
    const decision = decisionFor("2026-09-01", "2026-12-01")

    expect(decision.status).toBe(EXPIRY_STATUS.warning)
    expect(decision.replacementStatus).toBe(EXPIRY_REPLACEMENT_STATUS.soon)
    expect(decision.daysRemaining).toBe(84)
    expect(decision.practicalExpiry.toString()).toBe("2026-11-24")
    expect(decision.writable).toBe(true)
  })

  test("does_not_flag_one_day_beyond_three_calendar_months", () => {
    const decision = decisionFor("2026-09-01", "2026-12-02")

    expect(decision.status).toBe(EXPIRY_STATUS.normal)
    expect(decision.replacementStatus).toBe(EXPIRY_REPLACEMENT_STATUS.none)
    expect(decision.daysRemaining).toBe(85)
    expect(decision.practicalExpiry.toString()).toBe("2026-11-25")
  })

  test("caps_every_matched_label_at_seven_days_before_maximum", () => {
    const decision = decisionFor("2026-09-01", "2027-01-20")

    expect(decision.status).toBe(EXPIRY_STATUS.normal)
    expect(decision.practicalExpiry.toString()).toBe("2027-01-13")
    expect(decision.practicalExpiry.toString()).not.toBe("2027-03-01")
  })

  test("keeps_the_six_month_date_when_it_is_earlier_than_the_safety_cap", () => {
    const decision = decisionFor("2026-09-01", "2027-12-31")

    expect(decision.status).toBe(EXPIRY_STATUS.normal)
    expect(decision.practicalExpiry.toString()).toBe("2027-02-28")
    expect(decision.writable).toBe(true)
  })

  test("marks_a_past_maximum_as_expired_and_not_writable", () => {
    const decision = decisionFor("2026-09-01", "2026-08-24")

    expect(decision.status).toBe(EXPIRY_STATUS.forbidden)
    expect(decision.replacementStatus).toBe(EXPIRY_REPLACEMENT_STATUS.expired)
    expect(decision.daysRemaining).toBe(-15)
    expect(decision.writable).toBe(false)
  })

  test("marks_a_maximum_inside_the_safety_margin_as_expired", () => {
    const decision = decisionFor("2026-09-01", "2026-09-01")

    expect(decision.replacementStatus).toBe(EXPIRY_REPLACEMENT_STATUS.expired)
    expect(decision.daysRemaining).toBe(-7)
    expect(decision.writable).toBe(false)
  })

  test("refuses_to_write_when_the_seven_day_safety_date_is_not_future", () => {
    const decision = decisionFor("2026-09-01", "2026-09-08")

    expect(decision.status).toBe(EXPIRY_STATUS.forbidden)
    expect(decision.replacementStatus).toBe(EXPIRY_REPLACEMENT_STATUS.expired)
    expect(decision.daysRemaining).toBe(0)
    expect(decision.practicalExpiry.toString()).toBe("2026-09-01")
    expect(decision.writable).toBe(false)
  })

  test("allows_the_first_future_date_after_the_seven_day_safety_margin", () => {
    const decision = decisionFor("2026-09-01", "2026-09-09")

    expect(decision.status).toBe(EXPIRY_STATUS.warning)
    expect(decision.practicalExpiry.toString()).toBe("2026-09-02")
    expect(decision.writable).toBe(true)
  })

  test("six_months_clamps_to_non_leap_month_end", () => {
    const decision = decisionFor("2026-08-31", "2028-12-31")

    expect(decision.practicalExpiry.toString()).toBe("2027-02-28")
  })

  test("six_months_clamps_to_leap_month_end", () => {
    const decision = decisionFor("2023-08-31", "2025-12-31")

    expect(decision.practicalExpiry.toString()).toBe("2024-02-29")
  })

  test("maximum_expiry_clamps_from_leap_day", () => {
    const decision = classifyExpiry({
      manufacturingDate: Temporal.PlainDate.from("2025-08-01"),
      printedDuration: { unit: "months", value: 6 },
      slaughterStartDate: Temporal.PlainDate.from("2024-02-29"),
    })

    expect(decision.maximumExpiry.toString()).toBe("2026-02-28")
  })
})
