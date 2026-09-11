import { describe, expect, spyOn, test } from "bun:test"
import { access } from "node:fs/promises"
import { Temporal } from "@js-temporal/polyfill"
import { parseInventoryTable } from "../src/inventory-table.ts"
import type { MeatWatchGateway } from "../src/meatwatch-gateway.ts"
import { lookupSlaughterPeriods } from "../src/validation-data.ts"
import { runValidationSession } from "../src/validation-session.ts"
import {
  createFailingGateway,
  createSessionFixture,
  removeSessionFixture,
} from "./session-test-support.ts"

async function outputExists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  )
}

describe("session lookup failures", () => {
  const errors = [
    { kind: "malformed_response" },
    { kind: "timeout" },
    { kind: "network_failure" },
  ] as const

  for (const error of errors) {
    test(`session_blocks_batch_when_required_provider_${error.kind}`, async () => {
      // Given
      const fixture = await createSessionFixture(
        [["수입 돼지고기", "항정살", "칠레산", "912009700435"]],
        ["항정살500g.lafx"],
      )

      try {
        // When
        const result = await runValidationSession(
          {
            inventoryWorkbook: fixture.inventoryWorkbook,
            labelFolder: fixture.labelFolder,
            manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
            outputDirectory: fixture.outputDirectory,
            sessionId: "session-001",
          },
          { meatWatch: createFailingGateway(error) },
        )

        // Then
        expect(result).toEqual({
          error: {
            failures: [
              { historyNumber: "912009700435", provider: "meatwatch_import", reason: error.kind },
            ],
            kind: "trace_sources_blocked",
          },
          ok: false,
        })
        expect(await outputExists(fixture.outputDirectory)).toBe(false)
      } finally {
        await removeSessionFixture(fixture)
      }
    })
  }

  test("session_does_not_publish_other_labels_after_provider_timeout", async () => {
    // Given
    const fixture = await createSessionFixture(
      [
        ["수입 돼지고기", "항정살", "칠레산", "912009700435"],
        ["수입 돼지고기", "가브리살", "칠레산", "912009700436"],
      ],
      ["항정살500g.lafx", "가브리살500g.lafx"],
    )
    const lookups: string[] = []
    const meatWatch: MeatWatchGateway = {
      checkConnection: async () => ({ kind: "connected" }),
      lookupSlaughterPeriod: async (historyNumber) => {
        const value = String(historyNumber)
        lookups.push(value)
        return value === "912009700435"
          ? { ok: false, error: { kind: "timeout" } }
          : {
              ok: true,
              slaughterPeriod: {
                endDate: null,
                startDate: Temporal.PlainDate.from("2025-03-16"),
              },
            }
      },
    }

    try {
      // When
      const result = await runValidationSession(
        {
          inventoryWorkbook: fixture.inventoryWorkbook,
          labelFolder: fixture.labelFolder,
          manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
          outputDirectory: fixture.outputDirectory,
          sessionId: "session-001",
        },
        { meatWatch },
      )

      // Then
      expect(result).toEqual({
        error: {
          failures: [
            { historyNumber: "912009700435", provider: "meatwatch_import", reason: "timeout" },
          ],
          kind: "trace_sources_blocked",
        },
        ok: false,
      })
      expect(lookups.toSorted()).toEqual(["912009700435", "912009700436"])
      expect(await outputExists(fixture.outputDirectory)).toBe(false)
    } finally {
      await removeSessionFixture(fixture)
    }
  })

  test("lookup_session_enforces_one_deadline_across_readiness_and_records", async () => {
    const parsed = parseInventoryTable([
      ["품목", "상품명", "원산지", "이력번호"],
      ...Array.from({ length: 7 }, (_, index) => [
        "수입 소고기",
        `부위${index}`,
        "호주산",
        `81234567890${index}`,
      ]),
    ])
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
    const histories = parsed.rows.flatMap((row) =>
      row.historyNumber === null ? [] : [row.historyNumber],
    )
    let virtualNow = 0
    let calls = 0
    const now = spyOn(Date, "now").mockImplementation(() => virtualNow)
    try {
      const result = await lookupSlaughterPeriods(histories, {
        checkConnections: async () => ({ ok: true }),
        lookupSlaughterPeriod: async () => {
          calls += 1
          virtualNow += 9_999
          return {
            ok: true,
            slaughterPeriod: {
              endDate: null,
              startDate: Temporal.PlainDate.from("2025-01-01"),
            },
          }
        },
      })

      expect(result).toEqual({
        error: {
          failures: [
            { historyNumber: "812345678906", provider: "meatwatch_import", reason: "timeout" },
          ],
          ok: false,
        },
        ok: false,
      })
      expect(calls).toBe(7)
    } finally {
      now.mockRestore()
    }
  })
})
