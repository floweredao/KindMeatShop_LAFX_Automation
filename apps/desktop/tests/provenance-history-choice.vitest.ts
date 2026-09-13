import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { expect, test } from "vitest"
import { createRoutedHistoryGateway } from "../../../src/history-provider-routing.ts"
import { inventoryProductIdentityKey } from "../../../src/product-mapping.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
} from "../../../tests/session-test-support.ts"
import { openProvenanceLedger } from "../electron/provenance-ledger.ts"
import { prepareProvenanceValidation } from "../electron/provenance-validation.ts"

test("duplicate XLSX histories offer a revalidated choice through the real ledger", async () => {
  const label = "돼지고기/목살500g.lafx"
  const histories = ["951089200145", "915047900063"]
  const fixture = await createSessionFixture(
    histories.map((history) => ["수입 돼지고기", "목살", "독일", history]),
    [label],
  )
  const staging = join(fixture.root, "staging")
  await mkdir(staging)
  const opened = await openProvenanceLedger({ databasePath: join(fixture.root, "ledger.sqlite3") })
  if (opened.kind !== "ready") throw new Error(JSON.stringify(opened))
  const ledger = opened.ledger
  const { gateway } = createFixtureGateway({
    "951089200145": "2026-02-01",
    "915047900063": "2026-02-01",
  })
  const request = {
    ledger,
    roots: {
      currentRoot: null,
      originalRoot: fixture.labelFolder,
      outputRoot: fixture.outputDirectory,
      stagingParentPath: staging,
    },
    runId: "history-choice-required",
    sources: {
      historyGateway: createRoutedHistoryGateway({
        meatWatchImport: gateway,
        mtraceDomestic: gateway,
      }),
      inventoryWorkbook: fixture.inventoryWorkbook,
    },
  }
  try {
    const unresolved = await prepareProvenanceValidation(request)
    if (unresolved.kind === "ready" || unresolved.kind === "history_review_required") {
      await unresolved.cleanup()
    }
    const productMappingKey = inventoryProductIdentityKey({
      category: "수입 돼지고기",
      origin: "독일",
      productName: "목살",
    })
    expect(unresolved, JSON.stringify(unresolved)).toMatchObject({
      kind: "history_choice_required",
      items: [
        {
          relativePath: label,
          productMappingKey,
          candidateHistoryNumbers: histories.toSorted(),
        },
      ],
    })
    const stale = await prepareProvenanceValidation({
      ...request,
      runId: "history-choice-stale",
      sources: {
        ...request.sources,
        xlsxHistoryChoices: new Map([
          [
            label,
            {
              productMappingKey,
              historyNumber: "915047900063",
              candidateHistoryNumbers: ["915047900063", "803005407690"],
            },
          ],
        ]),
      },
    })
    expect(stale.kind).toBe("history_choice_required")
    if (stale.kind === "ready" || stale.kind === "history_review_required") {
      await stale.cleanup()
    }
    const selected = await prepareProvenanceValidation({
      ...request,
      runId: "history-choice-accepted",
      sources: {
        ...request.sources,
        xlsxHistoryChoices: new Map([
          [
            label,
            {
              productMappingKey,
              historyNumber: "915047900063",
              candidateHistoryNumbers: histories,
            },
          ],
        ]),
      },
    })
    expect(selected.kind).toBe("ready")
    if (selected.kind === "ready") {
      try {
        expect(selected.effectiveHistories.get(label)).toMatchObject({
          kind: "resolved",
          historyNumber: "915047900063",
          source: "xlsx",
        })
      } finally {
        await selected.cleanup()
      }
    } else if (selected.kind === "history_review_required") {
      await selected.cleanup()
    }
  } finally {
    ledger.close()
    await removeSessionFixture(fixture)
  }
})
