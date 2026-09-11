// @vitest-environment node

import { access, mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { describe, expect, test } from "vitest"
import {
  createRoutedHistoryGateway,
  type HistoryProvider,
} from "../../../src/history-provider-routing.ts"
import type { MeatWatchBlockedReason, MeatWatchGateway } from "../../../src/meatwatch-gateway.ts"
import { createSessionFixture, removeSessionFixture } from "../../../tests/session-test-support.ts"
import { openProvenanceLedger } from "../electron/provenance-ledger.ts"
import { errorMessage, runDesktopValidation } from "../electron/validation-adapter.ts"

const providers = [
  { historyNumber: "L12345678901234", provider: "mtrace_domestic" },
  { historyNumber: "912009700435", provider: "meatwatch_import" },
] as const satisfies readonly {
  readonly historyNumber: string
  readonly provider: HistoryProvider
}[]
const reasons = [
  "malformed_response",
  "approval_pending",
  "contract_unverified",
  "unconfigured",
  "network_failure",
  "timeout",
] as const satisfies readonly MeatWatchBlockedReason[]

for (const provenance of [false, true]) {
  describe(`provider diagnostics with provenance=${provenance}`, () => {
    for (const { historyNumber, provider } of providers) {
      for (const phase of ["connection", "record"] as const) {
        test.each(reasons)(`${provider} retains %s from ${phase}`, async (reason) => {
          // Given
          const relativePath = "항정살500g.lafx"
          const fixture = await createSessionFixture(
            [["돼지고기", "항정살", "국내산", historyNumber]],
            [relativePath],
            historyNumber,
          )
          const userData = await mkdtemp(join(tmpdir(), "kindmeat-diagnostic-"))
          const opened = await openProvenanceLedger({
            databasePath: join(userData, "provenance.sqlite3"),
          })
          if (opened.kind !== "ready") throw new Error(opened.kind)
          const calls: string[] = []
          const gateway: MeatWatchGateway = {
            checkConnection: async () => {
              calls.push("connection")
              return phase === "connection" ? { kind: "blocked", reason } : { kind: "connected" }
            },
            lookupSlaughterPeriod: async (history) => {
              calls.push(String(history))
              return {
                error:
                  reason === "malformed_response" ||
                  reason === "network_failure" ||
                  reason === "timeout"
                    ? { kind: reason }
                    : { kind: "unavailable", reason },
                ok: false,
              }
            },
          }
          const failures = [
            {
              ...(phase === "record" ? { historyNumber } : {}),
              provider,
              reason,
            },
          ]
          try {
            // When
            const result = await runDesktopValidation(
              {
                archiveDirectory: "",
                inventoryWorkbook: fixture.inventoryWorkbook,
                labelFolder: fixture.labelFolder,
                meatWatchSystemId: "test-only-id",
                mtraceServiceKey: "test-only-secret",
                openAtLogin: false,
                outputDirectory: fixture.outputDirectory,
              },
              {
                excludedLabelPaths: [],
                listedLabelFolder: fixture.labelFolder,
                listedLabelPaths: [relativePath],
                mode: "bulk",
              },
              {
                historyGateway: createRoutedHistoryGateway({
                  meatWatchImport: gateway,
                  mtraceDomestic: gateway,
                }),
                manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
                ...(provenance
                  ? {
                      provenance: {
                        currentRoot: null,
                        ledger: opened.ledger,
                        stagingParentPath: userData,
                      },
                    }
                  : {}),
                sessionId: "provider-diagnostic",
              },
            )

            // Then
            expect(result).toMatchObject({
              failures,
              kind: "blocked",
              reason: provenance ? "provider_unavailable" : "trace_sources_blocked",
            })
            if (result.kind !== "blocked") throw new Error(result.kind)
            expect(result.message).toBe(errorMessage({ failures, kind: "trace_sources_blocked" }))
            expect(JSON.stringify(result)).not.toContain("test-only-secret")
            expect(JSON.stringify(result)).not.toContain("test-only-id")
            expect(calls).toEqual(
              phase === "record" ? ["connection", historyNumber] : ["connection"],
            )
            await expect(access(fixture.outputDirectory)).rejects.toMatchObject({ code: "ENOENT" })
            expect(
              (await readdir(userData)).filter((name) => name.startsWith(".label-overlay-")),
            ).toEqual([])
          } finally {
            opened.ledger.close()
            await removeSessionFixture(fixture)
            await rm(userData, { force: true, recursive: true })
          }
        })
      }
    }
  })
}
