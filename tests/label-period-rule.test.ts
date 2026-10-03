import { describe, expect, test } from "bun:test"
import { inferLabelPeriodEnd } from "../src/label-period-rule.ts"
import { makeEditableLafxWithExpiryFixture, makeLafxTestFixture } from "./lafx-test-fixture.ts"

describe("inferLabelPeriodEnd", () => {
  test.each([
    ["2026.01.14", "소비기한:제조일로부터 7일", "same_day"],
    ["2026.01.13", "소비기한:제조일로부터 7일", "day_before"],
    ["2026.07.06", "소비기한:제조일로부터 6개월", "day_before"],
    ["2026.07.07", "소비기한:제조일로부터 6개월", "same_day"],
    ["2026.03.01", "소비기한:제조일로부터 7일", null],
  ] as const)("label printed %s for %s reads as %s", (expiry, printed, expected) => {
    // Given: the label was printed on 2026.01.07 with this expiry.
    const bytes = makeEditableLafxWithExpiryFixture(expiry, printed)

    // When
    const rule = inferLabelPeriodEnd(bytes)

    // Then
    expect(rule?.periodEnd ?? null).toBe(expected)
  })

  test("a label without a printed duration has no rule", () => {
    expect(inferLabelPeriodEnd(makeLafxTestFixture("제품명:가브리살"))).toBeNull()
  })
})
