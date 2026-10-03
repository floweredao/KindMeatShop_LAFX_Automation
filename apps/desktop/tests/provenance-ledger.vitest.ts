// @vitest-environment node

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, describe, expect, test } from "vitest"
import {
  openProvenanceLedger,
  provenanceBackupPath,
  provenancePreviousBackupPath,
  provenanceSchemaVersion,
} from "../electron/provenance-ledger.ts"

const contentHash = "a".repeat(64)
const fieldHash = "c".repeat(64)
const workspaceId = "11111111-1111-4111-8111-111111111111"
const firstRunId = "22222222-2222-4222-8222-222222222222"
const secondRunId = "33333333-3333-4333-8333-333333333333"
let root: string | undefined

async function databasePath(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), "kindmeat-provenance-"))
  return join(root, "label-provenance.sqlite3")
}

function workspaceInput() {
  return {
    currentRoot: "/labels/current",
    currentRootIdentity: "volume:9f2c|inode:44",
    id: workspaceId,
    originalRoot: "/labels/original",
    originalRootIdentity: "volume:9f2c|inode:12",
    outputRoot: "/labels/output",
    outputRootIdentity: null,
  }
}

function runInput(id: string, parentRunId: string | null = null) {
  return { id, parentRunId, workspaceId }
}

function observationInput(labelKey = "beef/loin", role = "field_current") {
  return {
    byteLength: 512,
    contentSha256: contentHash,
    historyNumber: "002123456789",
    labelKey,
    productMappingKey: "수입 소고기|미국산|스지",
    relativePath: `${labelKey}.lafx`,
    role,
    structuralFingerprint: "fields:3|spans:2",
  }
}

function adoptionInput(id: string, adoptedHistoryNumber: string) {
  return {
    acceptedRunId: null,
    adoptedHistoryNumber,
    fieldSha256: fieldHash,
    id,
    labelKey: "beef/loin",
    policyVersion: 1,
    productMappingKey: "수입 소고기|미국산|스지",
    provider: "mtrace_domestic" as const,
    providerVerifiedAt: "2026-08-29T00:00:00.000Z",
    relativePath: "beef/loin.lafx",
    resolvedXlsxHistoryNumber: "002123456789",
    slaughterDate: "2026-08-20",
    slaughterEndDate: null,
    source: "app_recorded" as const,
    structuralFingerprint: "fields:3|spans:2",
    workspaceId,
  }
}

afterEach(async () => {
  if (root !== undefined) {
    await rm(root, { force: true, recursive: true })
    root = undefined
  }
})

describe("provenance ledger", () => {
  test("creates_migrates_commits_and_reopens", async () => {
    // Given
    const path = await databasePath()
    const opened = await openProvenanceLedger({ databasePath: path })
    expect(opened.kind).toBe("ready")
    if (opened.kind !== "ready") return
    const workspace = opened.ledger.createWorkspace(workspaceInput())
    const run = opened.ledger.beginRun(runInput(firstRunId))
    opened.ledger.recordObservations(run.id, [
      observationInput("beef/loin", "original"),
      observationInput("beef/loin", "field_current"),
      observationInput("beef/loin", "output_planned"),
    ])

    // When
    opened.ledger.commitRun(run.id)
    const runtime = opened.ledger.runtimeFacts()
    opened.ledger.close()
    const reopened = await openProvenanceLedger({ databasePath: path })

    // Then
    expect(reopened.kind).toBe("ready")
    if (reopened.kind !== "ready") return
    const baseline = reopened.ledger.getActiveBaseline(workspace.id)
    expect(baseline).toMatchObject({ run: { id: run.id, status: "committed" } })
    expect(baseline?.observations.map((observation) => observation.role)).toEqual([
      "field_current",
      "original",
      "output_planned",
    ])
    expect(baseline?.observations[0]).toMatchObject({
      contentSha256: contentHash,
      productMappingKey: "수입 소고기|미국산|스지",
      structuralFingerprint: "fields:3|spans:2",
    })
    expect(reopened.ledger.getWorkspace(workspaceId)).toEqual(workspaceInput())
    expect(runtime).toMatchObject({
      foreignKeys: true,
      journalMode: "delete",
      schemaVersion: provenanceSchemaVersion,
      synchronous: "full",
      trustedSchema: false,
    })
    reopened.ledger.close()
  })

  test("rejects_label_paths_that_are_not_portable_relative_lafx_paths", async () => {
    // Given
    const path = await databasePath()
    const opened = await openProvenanceLedger({ databasePath: path })
    if (opened.kind !== "ready") throw new Error("ledger did not open")
    opened.ledger.createWorkspace(workspaceInput())
    const run = opened.ledger.beginRun(runInput(firstRunId))
    const unsafePaths = [
      "/labels/beef.lafx",
      "C:\\labels\\beef.lafx",
      "beef\\loin.lafx",
      "../beef.lafx",
      "beef/../loin.lafx",
      "./beef.lafx",
      "beef//loin.lafx",
      "beef/loin.txt",
      "",
    ]

    // When / Then
    for (const relativePath of unsafePaths) {
      expect(() =>
        opened.ledger.recordObservations(run.id, [{ ...observationInput(), relativePath }]),
      ).toThrow()
    }
    expect(opened.ledger.getRunObservations(run.id)).toEqual([])
    expect(opened.ledger.recordObservations(run.id, [observationInput()])).toBe(1)
    opened.ledger.close()
  })

  test("baseline_pointer_wins_when_the_clock_moves_backwards", async () => {
    // Given
    const path = await databasePath()
    let clock = "2026-08-29T10:00:00.000Z"
    const opened = await openProvenanceLedger({ databasePath: path, now: () => clock })
    if (opened.kind !== "ready") throw new Error("ledger did not open")
    opened.ledger.createWorkspace(workspaceInput())
    const earlier = opened.ledger.beginRun(runInput(firstRunId))
    opened.ledger.recordObservations(earlier.id, [observationInput()])
    opened.ledger.commitRun(earlier.id)

    // When the wall clock jumps backwards before the newer run commits
    clock = "2026-08-29T09:00:00.000Z"
    const later = opened.ledger.beginRun(runInput(secondRunId, earlier.id))
    opened.ledger.recordObservations(later.id, [observationInput("beef/rib")])
    opened.ledger.commitRun(later.id)

    // Then
    expect(opened.ledger.getActiveBaseline(workspaceId)?.run).toMatchObject({
      id: later.id,
      parentRunId: earlier.id,
      settledAt: "2026-08-29T09:00:00.000Z",
    })
    opened.ledger.close()
  })

  test("schema_stores_no_modification_time_columns", async () => {
    // Given
    const path = await databasePath()
    const opened = await openProvenanceLedger({ databasePath: path })
    if (opened.kind !== "ready") throw new Error("ledger did not open")

    // When
    const columns = opened.ledger.schemaColumns()

    // Then
    expect(columns.length).toBeGreaterThan(0)
    expect(columns.filter((column) => /mtime|modified|file_time/i.test(column))).toEqual([])
    opened.ledger.close()
  })

  test("malformed_or_newer_schema_requires_recovery_without_rewrite", async () => {
    // Given
    const path = await databasePath()
    const database = new DatabaseSync(path)
    database.exec("PRAGMA user_version = 999")
    database.close()

    // When
    const newer = await openProvenanceLedger({ databasePath: path })

    // Then
    expect(newer).toMatchObject({
      kind: "recovery_required",
      reason: "schema_newer_than_supported",
    })
    const unchanged = new DatabaseSync(path)
    expect(unchanged.prepare("PRAGMA user_version").get()).toEqual({ user_version: 999 })
    unchanged.close()

    // Given
    await rm(path)
    const malformed = new DatabaseSync(path)
    malformed.exec("CREATE TABLE unrelated (id INTEGER PRIMARY KEY) STRICT")
    malformed.exec(`PRAGMA user_version = ${provenanceSchemaVersion}`)
    malformed.close()

    // When
    const malformedResult = await openProvenanceLedger({ databasePath: path })

    // Then
    expect(malformedResult).toMatchObject({ kind: "recovery_required", reason: "schema_malformed" })
  })

  test("interrupted_transaction_and_pending_run_never_advance_active_baseline", async () => {
    // Given
    const path = await databasePath()
    const opened = await openProvenanceLedger({ databasePath: path })
    if (opened.kind !== "ready") throw new Error("ledger did not open")
    opened.ledger.createWorkspace(workspaceInput())
    const committed = opened.ledger.beginRun(runInput(firstRunId))
    opened.ledger.recordObservations(committed.id, [observationInput()])
    opened.ledger.commitRun(committed.id)
    const pending = opened.ledger.beginRun(runInput(secondRunId, committed.id))

    // When the batch violates a constraint halfway through
    expect(() =>
      opened.ledger.recordObservations(pending.id, [
        observationInput("beef/rib"),
        observationInput("beef/rib"),
      ]),
    ).toThrow()
    opened.ledger.close()
    const reopened = await openProvenanceLedger({ databasePath: path })

    // Then
    if (reopened.kind !== "ready") throw new Error("ledger did not reopen")
    expect(reopened.ledger.getRunObservations(pending.id)).toEqual([])
    expect(reopened.ledger.getRun(pending.id)?.status).toBe("interrupted")
    expect(reopened.ledger.getActiveBaseline(workspaceId)?.run.id).toBe(committed.id)
    reopened.ledger.close()
  })

  test("publication_journal_is_monotonic_and_unresolved_phases_survive_restart", async () => {
    // Given
    const path = await databasePath()
    const opened = await openProvenanceLedger({ databasePath: path })
    if (opened.kind !== "ready") throw new Error("ledger did not open")
    opened.ledger.createWorkspace(workspaceInput())
    const committed = opened.ledger.beginRun(runInput(firstRunId))
    opened.ledger.recordObservations(committed.id, [observationInput()])
    opened.ledger.commitRun(committed.id)
    const publishing = opened.ledger.beginRun(runInput(secondRunId, committed.id))
    opened.ledger.recordPublicationPhase({
      detail: "/labels/output/.tmp-run",
      phase: "prepared",
      runId: publishing.id,
    })
    opened.ledger.recordPublicationPhase({
      detail: "/labels/output",
      phase: "published",
      runId: publishing.id,
    })

    // When
    const regression = () =>
      opened.ledger.recordPublicationPhase({
        detail: "/labels/output/.tmp-run",
        phase: "prepared",
        runId: publishing.id,
      })

    // Then
    expect(regression).toThrow()
    opened.ledger.close()
    const reopened = await openProvenanceLedger({ databasePath: path })
    if (reopened.kind !== "ready") throw new Error("ledger did not reopen")
    expect(reopened.ledger.getInterruptedRuns(workspaceId)).toEqual([
      { lastPhase: "published", run: expect.objectContaining({ id: publishing.id }) },
    ])
    expect(reopened.ledger.getActiveBaseline(workspaceId)?.run.id).toBe(committed.id)
    reopened.ledger.close()
  })

  test("corrupt_primary_restores_only_from_integrity_checked_backup", async () => {
    // Given
    const path = await databasePath()
    const opened = await openProvenanceLedger({ databasePath: path })
    if (opened.kind !== "ready") throw new Error("ledger did not open")
    opened.ledger.createWorkspace(workspaceInput())
    const run = opened.ledger.beginRun(runInput(firstRunId))
    opened.ledger.recordObservations(run.id, [observationInput()])
    opened.ledger.commitRun(run.id)
    const backup = await opened.ledger.createVerifiedBackup()
    opened.ledger.close()
    await writeFile(path, "corrupt primary")

    // When
    const recovered = await openProvenanceLedger({ databasePath: path })

    // Then
    expect(backup).toMatchObject({ integrity: "ok", previousPath: null })
    expect(recovered).toMatchObject({ kind: "ready", restoredFromBackup: true })
    if (recovered.kind !== "ready") return
    expect(recovered.quarantinedPaths).toHaveLength(1)
    expect(await readFile(recovered.quarantinedPaths[0] ?? "", "utf8")).toBe("corrupt primary")
    expect(recovered.ledger.getActiveBaseline(workspaceId)?.run.id).toBe(run.id)
    expect(recovered.ledger.getPreviousBackupRecovery(workspaceId)).toBeNull()
    recovered.ledger.close()
  })

  test("backup_rotation_retains_the_previous_verified_generation", async () => {
    // Given
    const path = await databasePath()
    const opened = await openProvenanceLedger({ databasePath: path })
    if (opened.kind !== "ready") throw new Error("ledger did not open")
    opened.ledger.createWorkspace(workspaceInput())
    const older = opened.ledger.beginRun(runInput(firstRunId))
    opened.ledger.recordObservations(older.id, [observationInput()])
    opened.ledger.commitRun(older.id)
    await opened.ledger.createVerifiedBackup()
    const newer = opened.ledger.beginRun(runInput(secondRunId, older.id))
    opened.ledger.recordObservations(newer.id, [observationInput("beef/rib")])
    opened.ledger.commitRun(newer.id)
    const rotated = await opened.ledger.createVerifiedBackup()
    opened.ledger.close()

    // When both the primary and the current backup generation are unusable
    await writeFile(path, "corrupt primary")
    await writeFile(provenanceBackupPath(path), "corrupt current backup")
    const recovered = await openProvenanceLedger({ databasePath: path })

    // Then
    expect(rotated.previousPath).toBe(provenancePreviousBackupPath(path))
    expect(recovered).toMatchObject({
      kind: "ready",
      restoredFromBackup: true,
      restoredGeneration: "previous",
    })
    if (recovered.kind !== "ready") return
    expect(recovered.ledger.getActiveBaseline(workspaceId)?.run.id).toBe(older.id)
    expect(recovered.ledger.getPreviousBackupRecovery(workspaceId)).toMatchObject({
      candidateRoot: null,
      candidateRootIdentity: null,
      workspaceId,
    })
    expect(await readFile(provenanceBackupPath(path), "utf8")).toBe("corrupt current backup")
    recovered.ledger.close()
  })

  test("migrates_a_version_one_ledger_without_losing_workspace_state", async () => {
    // Given
    const path = await databasePath()
    const opened = await openProvenanceLedger({ databasePath: path })
    if (opened.kind !== "ready") throw new Error("ledger did not open")
    opened.ledger.createWorkspace(workspaceInput())
    opened.ledger.close()
    const legacy = new DatabaseSync(path)
    legacy.exec("DROP TABLE previous_backup_recovery")
    legacy.exec("DROP TABLE workspace_label_resets")
    legacy.exec("DROP TABLE managed_label_roots")
    legacy.exec("DROP TABLE managed_label_authority")
    legacy.exec("DROP TABLE managed_label_operations")
    legacy.exec("DROP TABLE managed_template_versions")
    legacy.exec("PRAGMA user_version = 1")
    legacy.close()

    // When
    const migrated = await openProvenanceLedger({ databasePath: path })

    // Then
    expect(migrated).toMatchObject({ kind: "ready", schemaVersion: provenanceSchemaVersion })
    if (migrated.kind !== "ready") return
    expect(migrated.ledger.getWorkspace(workspaceId)).toEqual(workspaceInput())
    expect(migrated.ledger.getPreviousBackupRecovery(workspaceId)).toBeNull()
    migrated.ledger.close()
  })

  test("corrupt_backup_is_rejected_and_returns_recovery_required", async () => {
    // Given
    const path = await databasePath()
    await writeFile(path, "corrupt primary")
    await writeFile(provenanceBackupPath(path), "corrupt backup")

    // When
    const result = await openProvenanceLedger({ databasePath: path })

    // Then
    expect(result).toMatchObject({ kind: "recovery_required", reason: "corrupt_no_valid_backup" })
    expect(result.quarantinedPaths).toHaveLength(1)
    expect(await readFile(provenanceBackupPath(path), "utf8")).toBe("corrupt backup")
  })

  test("duplicate_active_adoption_is_prevented_and_supersession_retains_evidence", async () => {
    // Given
    const path = await databasePath()
    const opened = await openProvenanceLedger({ databasePath: path })
    if (opened.kind !== "ready") throw new Error("ledger did not open")
    opened.ledger.createWorkspace(workspaceInput())
    const first = opened.ledger.adoptHistory(
      adoptionInput("44444444-4444-4444-8444-444444444444", "002123456789"),
    )

    // When
    const second = opened.ledger.adoptHistory({
      ...adoptionInput("55555555-5555-4555-8555-555555555555", "002987654321"),
      source: "accepted_external",
    })

    // Then
    expect(opened.ledger.getActiveAdoption(workspaceId, "beef/loin")).toEqual(second)
    expect(second).toMatchObject({
      adoptedHistoryNumber: "002987654321",
      source: "accepted_external",
      status: "active",
      supersededById: null,
      supersedesId: first.id,
    })
    expect(opened.ledger.getAdoption(first.id)).toEqual({
      ...first,
      status: "superseded",
      supersededById: second.id,
    })
    opened.ledger.close()

    // Then the schema itself, not only the API, forbids a second active row
    const database = new DatabaseSync(path)
    expect(() =>
      database.exec(
        `UPDATE history_adoptions SET status = 'active', superseded_by_id = NULL
         WHERE id = '${first.id}'`,
      ),
    ).toThrow()
    database.close()
  })

  test("adoption_lifecycle_settles_and_frees_the_active_slot", async () => {
    // Given
    const path = await databasePath()
    const opened = await openProvenanceLedger({ databasePath: path })
    if (opened.kind !== "ready") throw new Error("ledger did not open")
    opened.ledger.createWorkspace(workspaceInput())
    const adoption = opened.ledger.adoptHistory(
      adoptionInput("66666666-6666-4666-8666-666666666666", "002123456789"),
    )

    // When
    const settled = opened.ledger.settleAdoption({ adoptionId: adoption.id, status: "absorbed" })

    // Then
    expect(settled).toEqual({ ...adoption, status: "absorbed" })
    expect(opened.ledger.getActiveAdoption(workspaceId, "beef/loin")).toBeNull()
    const replacement = opened.ledger.adoptHistory(
      adoptionInput("77777777-7777-4777-8777-777777777777", "002555555555"),
    )
    expect(replacement).toMatchObject({ status: "active", supersedesId: null })
    opened.ledger.close()
  })

  test("published_commit_rolls_back_workspace_and_baseline_when_absorption_fails", async () => {
    // Given
    const path = await databasePath()
    const opened = await openProvenanceLedger({ databasePath: path })
    expect(opened.kind).toBe("ready")
    if (opened.kind !== "ready") return
    const ledger = opened.ledger
    ledger.createWorkspace(workspaceInput())
    ledger.beginRun(runInput(firstRunId))
    ledger.recordObservations(firstRunId, [observationInput()])
    ledger.commitRun(firstRunId)
    ledger.beginRun(runInput(secondRunId, firstRunId))

    // When
    const commit = () =>
      ledger.commitPublishedRun({
        absorptionAdoptionIds: ["missing-adoption"],
        currentRoot: "/labels/published",
        currentRootIdentity: "volume:9f2c|inode:99",
        fieldCurrentObservations: [{ ...observationInput(), role: "field_current" }],
        outputRootIdentity: "volume:9f2c|inode:99",
        runId: secondRunId,
        workspaceId,
      })

    // Then
    expect(commit).toThrow(/missing-adoption/)
    expect(ledger.getWorkspace(workspaceId)?.currentRoot).toBe("/labels/current")
    expect(ledger.getActiveBaseline(workspaceId)?.run.id).toBe(firstRunId)
    expect(ledger.getRun(secondRunId)?.status).toBe("pending")
    ledger.close()
  })

  test("migration_failure_rolls_back_schema_and_version", async () => {
    // Given
    const path = await databasePath()
    const database = new DatabaseSync(path)
    database.exec("CREATE TABLE runs (wrong INTEGER) STRICT")
    database.close()

    // When
    const result = await openProvenanceLedger({ databasePath: path })

    // Then
    expect(result).toMatchObject({ kind: "recovery_required", reason: "migration_failed" })
    const unchanged = new DatabaseSync(path)
    expect(unchanged.prepare("PRAGMA user_version").get()).toEqual({ user_version: 0 })
    expect(
      unchanged.prepare("SELECT name FROM sqlite_schema WHERE name = 'workspaces'").get(),
    ).toBeUndefined()
    unchanged.close()
  })
})
