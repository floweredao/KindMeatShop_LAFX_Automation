import { createHash } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { classifyHistoryProvider } from "../../../src/history-provider-routing.ts"
import { parseHistoryNumber } from "../../../src/inventory-table.ts"
import { matchLabelsToInventory } from "../../../src/label-matching.ts"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import { readInventoryWorkbook } from "../../../src/xlsx-reader.ts"
import { createDesktopHistoryGateway } from "../electron/validation-adapter.ts"
import { cleanupManagedQa, createManagedQaFixture } from "./managed-workflow-support.ts"
import { assertQa } from "./provenance-workflow-support.ts"

const fixture = await createManagedQaFixture()
const reportPath = path.resolve(
  process.argv[2] ?? ".omo/evidence/managed-workflow/corpus-health.json",
)
try {
  const inventory = await readInventoryWorkbook(fixture.inventoryWorkbook)
  assertQa(inventory.ok, "Copied actual workbook must parse")
  const matching = matchLabelsToInventory(fixture.labels, inventory.rows)
  assertQa(matching.ok, "Actual labels must have consistent species")
  const candidates = new Map<string, readonly string[]>()
  for (const label of fixture.labels) {
    const embedded = locateLafxHistoryNumber(await readFile(label.absolutePath))
    candidates.set(label.relativePath, [
      ...new Set([
        ...(embedded === null ? [] : [String(embedded)]),
        ...matching.matches
          .filter((item) => item.label.relativePath === label.relativePath)
          .map((item) => String(item.inventory.historyNumber)),
      ]),
    ])
  }
  const gateway = createDesktopHistoryGateway({
    archiveDirectory: "",
    inventoryWorkbook: fixture.inventoryWorkbook,
    labelFolder: fixture.labelFolder,
    meatWatchSystemId: (await readFile(".omo/meatwatch-system-id.txt", "utf8")).trim(),
    mtraceServiceKey: (await readFile(".omo/mtrace-service-key.txt", "utf8")).trim(),
    openAtLogin: false,
    outputDirectory: "",
  })
  const readiness = await gateway.checkConnections(["meatwatch_import", "mtrace_domestic"])
  assertQa(readiness.ok, "Official providers must be ready for the corpus audit")
  const results = new Map<
    string,
    {
      readonly verified: boolean
      readonly fatal: boolean
      readonly reason: string | null
    }
  >()
  const unique = [...new Set([...candidates.values()].flat())]
  for (const text of unique) {
    const history = parseHistoryNumber(text)
    if (history === null) {
      results.set(text, { verified: false, fatal: false, reason: "invalid_history_number" })
      continue
    }
    const result = await gateway.lookupSlaughterPeriod(history)
    results.set(
      text,
      result.ok
        ? { verified: true, fatal: false, reason: null }
        : {
            verified: false,
            fatal: result.error.kind !== "unknown_record",
            reason: result.error.kind,
          },
    )
    console.log(`CORPUS_PROGRESS ${results.size}/${unique.length}`)
  }
  const labels = [...candidates].map(([relativePath, histories]) => ({
    relativePath,
    candidateCount: histories.length,
    records: histories.map((history) => {
      const outcome = results.get(history)
      assertQa(outcome !== undefined, "Corpus lookup result is missing")
      return {
        fingerprint: createHash("sha256").update(history).digest("hex").slice(0, 16),
        provider: classifyHistoryProvider(history),
        ...outcome,
      }
    }),
  }))
  const blockedLabelPaths = labels
    .filter((label) => label.records.some((record) => record.fatal))
    .map((label) => label.relativePath)
  await mkdir(path.dirname(reportPath), { recursive: true })
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        observedAt: new Date().toISOString(),
        labelCount: fixture.labels.length,
        workbookRows: inventory.rows.length,
        workbookSha256: inventory.sha256,
        uniqueHistories: unique.length,
        verifiedHistories: [...results.values()].filter((result) => result.verified).length,
        blockedLabelPaths,
        missingHistoryLabelPaths: labels
          .filter((label) => label.candidateCount === 0)
          .map((label) => label.relativePath),
        mappingRequiredPaths: matching.mappingRequired.map((item) => item.relativePath),
        labels,
      },
      null,
      2,
    ),
  )
  console.log(
    `CORPUS_DONE ${JSON.stringify({
      labels: fixture.labels.length,
      histories: unique.length,
      verifiedHistories: [...results.values()].filter((result) => result.verified).length,
      blockedLabels: blockedLabelPaths.length,
    })}`,
  )
} finally {
  await cleanupManagedQa(fixture)
}
