import { expect, test } from "bun:test"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { locateLafxEditableFields } from "../src/lafx-editable-fields.ts"
import { runValidationSession } from "../src/validation-session.ts"
import {
  makeEditableLafxWithExpiryFixture,
  makeEditableLafxWithProductTextFixture,
} from "./lafx-test-fixture.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
} from "./session-test-support.ts"

const cases = [
  ["돼지고기/가브리살500g.lafx", "소비기한:제조일로부터 7일 이내", "2026.09.19"],
  ["냉장/가브리살500g.lafx", "유통기한:제조일로부터 12개월", "2027.09.12"],
  ["돼지고기/가브리살500g.lafx", "소비기한:제조일로부터 4개월", "2027.01.12"],
] as const

for (const [relativePath, printedText, expectedExpiry] of cases) {
  test(`printed_duration_controls_published_expiry_${expectedExpiry}`, async () => {
    // Given: printed policy deliberately differs from the folder-derived policy.
    const fixture = await createSessionFixture(
      [["수입 돼지고기", "가브리살", "스페인", "951089200145"]],
      [relativePath],
    )
    try {
      const sourcePath = join(fixture.labelFolder, relativePath)
      await writeFile(sourcePath, makeEditableLafxWithProductTextFixture(printedText))
      const sourceHashes = await fixture.sourceHashes()
      const source = await readFile(sourcePath)
      const { gateway } = createFixtureGateway({ "951089200145": "2026-01-01" })
      // When
      const result = await runValidationSession(
        {
          ...fixture,
          manufacturingDate: Temporal.PlainDate.from("2026-09-13"),
          sessionId: "printed-duration",
        },
        { meatWatch: gateway },
      )
      // Then
      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error(JSON.stringify(result.error))
      expect(result.failedFiles).toEqual([])
      expect(result.modifiedFiles).toEqual([relativePath])
      if (!result.output?.currentPath) throw new Error("Expected published copy")
      const output = await readFile(join(result.output.currentPath, relativePath))
      expect(locateLafxEditableFields(output)?.practicalExpiry.content.value).toBe(expectedExpiry)
      expect(output.includes(Buffer.from(printedText, "utf16le"))).toBe(true)
      expect(await readFile(sourcePath)).toEqual(source)
      expect(await fixture.sourceHashes()).toEqual(sourceHashes)
    } finally {
      await removeSessionFixture(fixture)
    }
  })
}

for (const [printedExpiry, expectedExpiry] of [
  ["2026.01.14", "2026.09.20"],
  ["2026.01.13", "2026.09.19"],
] as const) {
  test(`a_seven_day_label_printed_${printedExpiry}_keeps_its_own_period_end`, async () => {
    // Given: the label was packed 2026.01.07 and printed this expiry for 7 days.
    const relativePath = "돼지고기/냉장/목살 500g.lafx"
    const fixture = await createSessionFixture(
      [["돼지고기", "목살", "국내산", "951089200145"]],
      [relativePath],
    )
    try {
      await writeFile(
        join(fixture.labelFolder, relativePath),
        makeEditableLafxWithExpiryFixture(printedExpiry, "소비기한:제조일로부터 7일"),
      )
      const { gateway } = createFixtureGateway({ "951089200145": "2026-09-01" })
      // When
      const result = await runValidationSession(
        {
          ...fixture,
          manufacturingDate: Temporal.PlainDate.from("2026-09-13"),
          sessionId: "label-period-rule",
        },
        { meatWatch: gateway },
      )
      // Then
      if (!result.ok || !result.output?.currentPath) throw new Error(JSON.stringify(result))
      expect(result.modifiedFiles).toEqual([relativePath])
      const output = await readFile(join(result.output.currentPath, relativePath))
      expect(locateLafxEditableFields(output)?.practicalExpiry.content.value).toBe(expectedExpiry)
    } finally {
      await removeSessionFixture(fixture)
    }
  })
}

for (const printedText of [
  "제품명:가브리살",
  "소비기한:제조일로부터 여러 개월",
  "소비기한:제조일로부터 7일\r\n유통기한:제조일로부터 6개월",
] as const) {
  test(`keeps_the_printed_date_gap_without_a_readable_duration_${printedText.length}`, async () => {
    // Given: no single readable "제조일로부터 N" line; the label prints 2026.01.07 -> 2026.07.06.
    const relativePath = "냉장/가브리살500g.lafx"
    const fixture = await createSessionFixture(
      [["수입 돼지고기", "가브리살", "스페인", "951089200145"]],
      [relativePath],
    )
    try {
      await writeFile(
        join(fixture.labelFolder, relativePath),
        makeEditableLafxWithProductTextFixture(printedText),
      )
      const { gateway } = createFixtureGateway({ "951089200145": "2026-01-01" })
      // When
      const result = await runValidationSession(
        {
          ...fixture,
          manufacturingDate: Temporal.PlainDate.from("2026-09-13"),
          sessionId: "printed-date-gap",
        },
        { meatWatch: gateway },
      )
      // Then: the same 180-day gap from the new packaging date.
      if (!result.ok || !result.output?.currentPath) throw new Error(JSON.stringify(result))
      expect(result.failedFiles).toEqual([])
      expect(result.modifiedFiles).toEqual([relativePath])
      const output = await readFile(join(result.output.currentPath, relativePath))
      expect(locateLafxEditableFields(output)?.practicalExpiry.content.value).toBe("2027.03.12")
    } finally {
      await removeSessionFixture(fixture)
    }
  })
}
