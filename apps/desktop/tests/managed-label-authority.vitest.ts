// @vitest-environment node

import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { openProvenanceLedger } from "../electron/provenance-ledger.ts"

test("scoped restore preserves other labels and restores historical authority across reopen", async () => {
  // Given
  const root = await mkdtemp(join(tmpdir(), "managed-authority-"))
  const databasePath = join(root, "ledger.sqlite")
  const opened = await openProvenanceLedger({ databasePath })
  if (opened.kind !== "ready") throw new Error(opened.kind)
  let ledger = opened.ledger
  try {
    ledger.createWorkspace({
      id: "store",
      originalRoot: "/templates",
      originalRootIdentity: "template-identity",
      currentRoot: "/active",
      currentRootIdentity: "active-identity",
      outputRoot: "/internal",
    })
    const publish = (id: string, historyNumber: string) => {
      ledger.beginRun({ id, workspaceId: "store" })
      ledger.recordObservations(
        id,
        ["a", "b"].flatMap((labelKey) =>
          (["original", "field_current", "output_actual"] as const).map((role) => ({
            labelKey,
            relativePath: `${labelKey}.lafx`,
            role,
            byteLength: 4,
            contentSha256: "a".repeat(64),
            historyNumber,
            structuralFingerprint: "structure",
            productMappingKey: "product",
          })),
        ),
      )
      ledger.commitRun(id)
    }
    publish("first", "001")
    ledger.adoptHistory({
      id: "adoption",
      workspaceId: "store",
      labelKey: "a",
      relativePath: "a.lafx",
      adoptedHistoryNumber: "accepted",
      acceptedRunId: "first",
      fieldSha256: "a".repeat(64),
      structuralFingerprint: "structure",
      productMappingKey: "product",
      resolvedXlsxHistoryNumber: "001",
      provider: "mtrace_domestic",
      providerVerifiedAt: "2026-08-01T00:00:00.000Z",
      slaughterDate: "2026-07-01",
      policyVersion: 1,
      source: "accepted_external",
    })
    const snapshot = ledger.captureLabelAuthority("store", ["a.lafx", "b.lafx"])
    publish("second", "002")
    ledger.settleAdoption({ adoptionId: "adoption", status: "revoked" })
    ledger.beginRun({ id: "restore", workspaceId: "store" })

    // When
    ledger.restoreLabelAuthority({
      runId: "restore",
      snapshot,
      relativePaths: ["a.lafx"],
    })
    ledger.close()
    const reopened = await openProvenanceLedger({ databasePath })
    if (reopened.kind !== "ready") throw new Error(reopened.kind)
    ledger = reopened.ledger

    // Then
    expect(ledger.getRun("restore")?.status).toBe("committed")
    expect(ledger.getLatestPublishedHistory("store", "a")?.historyNumber).toBe("001")
    expect(ledger.getLatestPublishedHistory("store", "b")?.historyNumber).toBe("002")
    expect(ledger.getLatestAcceptedAdoption("store", "a")).toMatchObject({
      adoptedHistoryNumber: "accepted",
      providerVerifiedAt: "2026-08-01T00:00:00.000Z",
      status: "active",
    })
    expect(
      ledger
        .getActiveBaseline("store")
        ?.observations.find((entry) => entry.labelKey === "a" && entry.role === "field_current")
        ?.historyNumber,
    ).toBe("001")
    expect(
      ledger.getRunObservations("restore").some((entry) => entry.role === "output_actual"),
    ).toBe(false)
  } finally {
    ledger.close()
    await rm(root, { recursive: true, force: true })
  }
})
