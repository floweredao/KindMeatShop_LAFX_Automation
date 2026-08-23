import { describe, expect, test } from "bun:test"
import { Temporal } from "@js-temporal/polyfill"
import {
  calculateDateOnlyExpiry,
  isColdStorageLabelPath,
  LABEL_DATE_POLICY,
} from "../src/label-processing-policy.ts"

describe("isColdStorageLabelPath", () => {
  test("matches_an_exact_cold_directory_and_all_descendants", () => {
    expect(isColdStorageLabelPath("C:\\라벨", "돼지고기/냉장/삼겹살500g.lafx")).toBe(true)
    expect(isColdStorageLabelPath("C:\\라벨", "냉장/행사/삼겹살500g.lafx")).toBe(true)
    expect(isColdStorageLabelPath("C:\\라벨\\냉장", "삼겹살500g.lafx")).toBe(true)
  })

  test("does_not_match_a_filename_or_similar_directory_name", () => {
    expect(isColdStorageLabelPath("C:\\라벨", "돼지고기/냉장삼겹살500g.lafx")).toBe(false)
    expect(isColdStorageLabelPath("C:\\라벨", "돼지고기/냉장고/삼겹살500g.lafx")).toBe(false)
  })

  test("uses_the_source_root_as_part_of_the_cold_storage_boundary", () => {
    expect(isColdStorageLabelPath("C:\\라벨\\냉장", "돼지고기/삼겹살500g.lafx")).toBe(true)
  })
})

describe("calculateDateOnlyExpiry", () => {
  test("uses_six_days_for_cold_storage", () => {
    const expiry = calculateDateOnlyExpiry(
      Temporal.PlainDate.from("2026-09-01"),
      LABEL_DATE_POLICY.cold,
    )

    expect(expiry.toString()).toBe("2026-09-07")
  })

  test("uses_six_calendar_months_for_other_date_only_labels", () => {
    const expiry = calculateDateOnlyExpiry(
      Temporal.PlainDate.from("2026-08-31"),
      LABEL_DATE_POLICY.standard,
    )

    expect(expiry.toString()).toBe("2027-02-28")
  })
})
