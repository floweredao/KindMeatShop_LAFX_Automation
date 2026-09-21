import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import {
  candidateHistories,
  verifyHistories,
} from "../apps/desktop/electron/provenance-validation-history.ts"
import {
  observeLabel,
  xlsxSelectionFor,
} from "../apps/desktop/electron/provenance-validation-observations.ts"
import {
  decideLabel,
  type LabelEntry,
} from "../apps/desktop/electron/provenance-validation-reconcile.ts"
import { scanLabelFolder } from "../src/label-inventory.ts"
import { locateLafxEditableFields } from "../src/lafx-editable-fields.ts"
import type { SlaughterPeriod } from "../src/meatwatch-gateway.ts"
import { readStandardLabelData } from "../src/validation-data.ts"
import { runValidationSession } from "../src/validation-session.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
} from "./session-test-support.ts"

for (const source of ["database", "correction"] as const) {
  for (const embedded of ["", "951089200145"]) {
    test(`unmatched_${source}_history_is_verified_and_published_with_${embedded === "" ? "missing" : "older"}_embedded_history`, async () => {
      // Given
      const relativePath = "돼지고기/꽃삼겹살500g.lafx"
      const history = "915047900099"
      const fixture = await createSessionFixture(
        [["수입 돼지고기", "수입삼겹살", "독일", "915047900063"]],
        [relativePath],
        embedded,
      )
      const { gateway, lookups } = createFixtureGateway({
        [history]: "2026-08-10",
        "951089200145": "2026-08-01",
      })
      try {
        const hashes = await fixture.sourceHashes()
        const scan = await scanLabelFolder(fixture.labelFolder)
        if (!scan.ok || scan.labels[0] === undefined) throw new Error("Missing fixture label")
        const label = scan.labels[0]
        const data = await readStandardLabelData(fixture.inventoryWorkbook, scan.labels)
        if (!data.ok) throw new Error(JSON.stringify(data.error))
        const bytes = await readFile(label.absolutePath)
        const xlsx = xlsxSelectionFor(data.matching, relativePath)
        const observation = observeLabel({
          label,
          originalBytes: bytes,
          selectedBytes: bytes,
          xlsx,
        })
        const entry: LabelEntry = {
          adoption: null,
          latestPublished:
            source === "database"
              ? {
                  historyNumber: history,
                  productMappingKey: observation.productMappingKey,
                  structuralFingerprint: observation.structuralFingerprint,
                }
              : null,
          label,
          observation,
          original: {
            byteLength: bytes.length,
            contentSha256: label.sha256,
            historyNumber: embedded === "" ? null : embedded,
          },
          xlsx,
        }
        const correction = source === "correction" ? history : null
        const periods = new Map<string, SlaughterPeriod>()
        const verified = await verifyHistories(
          { checkConnections: async () => ({ ok: true }), ...gateway },
          candidateHistories(entry, correction),
          periods,
        )
        if (verified.kind !== "verified") throw new Error(JSON.stringify(verified))
        const decision = decideLabel({
          ambiguous: false,
          baseline: null,
          correction,
          entry,
          periods,
          providerVerification: verified.kind,
          workspace: { workspaceId: "a", rootIdentity: fixture.labelFolder },
        })
        if (decision.kind !== "resolved") throw new Error(JSON.stringify(decision))
        expect(decision.decision).toEqual({
          historyNumber: history,
          kind: "resolved",
          source: "adoption",
        })
        // When
        const result = await runValidationSession(
          {
            inventoryWorkbook: fixture.inventoryWorkbook,
            labelFolder: fixture.labelFolder,
            manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
            outputDirectory: fixture.outputDirectory,
            sessionId: "provenance-fallback",
          },
          { meatWatch: gateway, effectiveHistories: new Map([[relativePath, decision.decision]]) },
        )
        // Then
        expect(data.matching.mappingRequired).toEqual([])
        expect(xlsx).toEqual({ kind: "none" })
        expect(result.ok).toBe(true)
        if (!result.ok || result.output?.currentPath == null) {
          throw new Error(JSON.stringify(result))
        }
        expect(result.failedFiles).toEqual([])
        expect(result.modifiedFiles).toEqual([relativePath])
        expect(result.historySources).toEqual([{ relativePath, source: "adoption" }])
        expect(lookups).toEqual(embedded === "" ? [history, history] : [embedded, history, history])
        expect(
          locateLafxEditableFields(await readFile(join(result.output.currentPath, relativePath)))
            ?.historyNumber.content.value,
        ).toBe(`이력번호: ${history}`)
        expect(await fixture.sourceHashes()).toEqual(hashes)
      } finally {
        await removeSessionFixture(fixture)
      }
    })
  }
}
