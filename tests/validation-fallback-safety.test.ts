import { expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import type { EffectiveHistoryDecision, ValidationFileFailure } from "../src/validation-plan.ts"
import { runValidationSession } from "../src/validation-session.ts"
import { makeDateEditableLafxTestFixture } from "./lafx-test-fixture.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
} from "./session-test-support.ts"

const cases: readonly {
  readonly name: string
  readonly decision?: EffectiveHistoryDecision
  readonly dateOnly?: boolean
  readonly registered?: boolean
  readonly reason: ValidationFileFailure["reason"]
  readonly lookups: readonly string[]
}[] = [
  {
    name: "missing_history",
    reason: "invalid_history_number",
    lookups: [],
  },
  {
    name: "blocked_correction",
    decision: { kind: "blocked", reason: "history_number_not_registered" },
    reason: "history_number_not_registered",
    lookups: [],
  },
  {
    name: "empty_resolved_history",
    decision: { kind: "resolved", historyNumber: "", source: "adoption" },
    reason: "invalid_history_number",
    lookups: [],
  },
  {
    name: "unregistered_resolved_history",
    decision: { kind: "resolved", historyNumber: "915047900099", source: "adoption" },
    reason: "history_number_not_registered",
    lookups: ["915047900099"],
  },
  {
    name: "missing_history_field",
    decision: { kind: "resolved", historyNumber: "915047900099", source: "adoption" },
    dateOnly: true,
    registered: true,
    reason: "editable_fields_not_unique",
    lookups: ["915047900099"],
  },
]

for (const item of cases) {
  test(`unmatched_label_never_publishes_date_only_output_when_${item.name}`, async () => {
    // Given
    const relativePath = "돼지고기/꽃삼겹살500g.lafx"
    const fixture = await createSessionFixture(
      [["수입 돼지고기", "수입삼겹살", "독일", "915047900063"]],
      [relativePath],
      "",
    )
    const { gateway, lookups } = createFixtureGateway(
      item.registered ? { "915047900099": "2026-08-01" } : {},
    )
    try {
      if (item.dateOnly) {
        await writeFile(join(fixture.labelFolder, relativePath), makeDateEditableLafxTestFixture())
      }
      const hashes = await fixture.sourceHashes()
      // When
      const result = await runValidationSession(
        {
          inventoryWorkbook: fixture.inventoryWorkbook,
          labelFolder: fixture.labelFolder,
          manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
          outputDirectory: fixture.outputDirectory,
          sessionId: "fallback-safety",
        },
        {
          meatWatch: gateway,
          ...(item.decision === undefined
            ? {}
            : { effectiveHistories: new Map([[relativePath, item.decision]]) }),
        },
      )
      // Then
      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error(JSON.stringify(result.error))
      expect(result.modifiedFiles).toEqual([])
      expect(result.historySources).toEqual([])
      expect(
        result.failedFiles.map(({ relativePath, reason }) => ({ relativePath, reason })),
      ).toEqual([{ relativePath, reason: item.reason }])
      expect(result.output?.currentPath ?? null).toBeNull()
      expect(lookups).toEqual([...item.lookups])
      expect(await fixture.sourceHashes()).toEqual(hashes)
    } finally {
      await removeSessionFixture(fixture)
    }
  })
}
