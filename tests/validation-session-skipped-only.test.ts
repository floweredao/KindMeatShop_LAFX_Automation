import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { runValidationSession } from "../src/validation-session.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
} from "./session-test-support.ts"

test("session_validates_embedded_history_before_updating_an_only_blank_history_label", async () => {
  const labelName = "가브리살500g(구이용).lafx"
  const fixture = await createSessionFixture(
    [["수입 돼지고기", "가브리살", "칠레산", null]],
    [labelName],
  )
  const { gateway, lookups } = createFixtureGateway({ "951089200145": "2025-05-01" })
  const sourceHashes = await fixture.sourceHashes()

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-only-skipped-label",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.historySources).toEqual([{ relativePath: labelName, source: "embedded" }])
      expect(result.output?.editedCount).toBe(1)
      expect(result.output?.copiedCount).toBe(0)
      if (result.output?.currentPath !== null && result.output !== null) {
        const source = await readFile(join(fixture.labelFolder, labelName))
        const output = await readFile(join(result.output.currentPath, labelName))
        expect(output.equals(source)).toBe(false)
      }
    }
    expect(lookups).toEqual(["951089200145"])
    expect(await fixture.sourceHashes()).toEqual(sourceHashes)
  } finally {
    await removeSessionFixture(fixture)
  }
})
