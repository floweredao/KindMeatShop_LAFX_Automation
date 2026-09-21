import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { locateLafxEditableFields } from "../src/lafx-editable-fields.ts"
import { runValidationSession } from "../src/validation-session.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
} from "./session-test-support.ts"

for (const workbook of ["unrelated", "missing"] as const) {
  test(`unmatched_label_publishes_verified_embedded_history_when_workbook_is_${workbook}`, async () => {
    // Given
    const relativePath = "돼지고기/꽃삼겹살500g.lafx"
    const fixture = await createSessionFixture(
      [["수입 돼지고기", "수입삼겹살", "독일", "915047900063"]],
      [relativePath],
    )
    const { gateway, lookups } = createFixtureGateway({ "951089200145": "2026-08-01" })
    try {
      const hashes = await fixture.sourceHashes()
      // When
      const result = await runValidationSession(
        {
          inventoryWorkbook: workbook === "missing" ? "" : fixture.inventoryWorkbook,
          labelFolder: fixture.labelFolder,
          manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
          outputDirectory: fixture.outputDirectory,
          sessionId: "unmatched",
        },
        { meatWatch: gateway },
      )
      // Then
      expect(result.ok).toBe(true)
      if (!result.ok || result.output?.currentPath == null) {
        throw new Error(JSON.stringify(result))
      }
      expect(result.modifiedFiles).toEqual([relativePath])
      expect(result.failedFiles).toEqual([])
      expect(result.historySources).toEqual([{ relativePath, source: "embedded" }])
      expect(lookups).toEqual(["951089200145"])
      const fields = locateLafxEditableFields(
        await readFile(join(result.output.currentPath, relativePath)),
      )
      expect(fields?.historyNumber.content.value).toBe("이력번호: 951089200145")
      expect(fields?.manufacturingDate.content.value).toBe("2026.09.01")
      expect(await fixture.sourceHashes()).toEqual(hashes)
    } finally {
      await removeSessionFixture(fixture)
    }
  })
}
