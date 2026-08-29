import { existsSync, rmSync } from "node:fs"
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  openProvenanceLedger,
  provenanceBackupPath,
  provenanceLedgerFileName,
  provenancePreviousBackupPath,
  provenanceSchemaVersion,
} from "../electron/provenance-ledger.ts"

const scenarioFlagIndex = process.argv.indexOf("--scenario")
const scenario = scenarioFlagIndex === -1 ? "" : (process.argv[scenarioFlagIndex + 1] ?? "")
const evidenceDirectory = process.env.KINDMEAT_LEDGER_EVIDENCE_DIR ?? ""
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const electronApp = process.env.ELECTRON_RUN_AS_NODE === "1" ? null : (await import("electron")).app
const checks = []
const contentHash = "d".repeat(64)
const smokeWorkspaceId = "11111111-1111-4111-8111-111111111111"

function check(label, passed, detail) {
  checks.push({ detail: detail ?? null, label, passed })
}

function observation(labelKey, role) {
  return {
    byteLength: 4096,
    contentSha256: contentHash,
    historyNumber: "002123456789",
    labelKey,
    productMappingKey: "수입 소고기|미국산|스지",
    relativePath: `${labelKey}.lafx`,
    role,
    structuralFingerprint: "fields:3|spans:2",
  }
}

function workspaceInput(userDataPath) {
  return {
    currentRoot: path.join(userDataPath, "current"),
    currentRootIdentity: "smoke-current-root",
    id: smokeWorkspaceId,
    originalRoot: path.join(userDataPath, "original"),
    originalRootIdentity: "smoke-original-root",
    outputRoot: path.join(userDataPath, "output"),
    outputRootIdentity: null,
  }
}

async function openReady(databasePath) {
  const opened = await openProvenanceLedger({ databasePath })
  if (opened.kind !== "ready") throw new Error(`ledger not ready: ${opened.reason}`)
  return opened
}

async function commitRun(ledger, runId, parentRunId, labelKey) {
  const run = ledger.beginRun({ id: runId, parentRunId, workspaceId: smokeWorkspaceId })
  ledger.recordObservations(run.id, [
    observation(labelKey, "original"),
    observation(labelKey, "field_current"),
    observation(labelKey, "output_actual"),
  ])
  ledger.commitRun(run.id)
  return run
}

async function runFreshAndReopen(databasePath, userDataPath) {
  const opened = await openReady(databasePath)
  const facts = opened.ledger.runtimeFacts()
  opened.ledger.createWorkspace(workspaceInput(userDataPath))
  const run = await commitRun(opened.ledger, "22222222-2222-4222-8222-222222222222", null, "beef")
  const rollbackRun = opened.ledger.beginRun({
    id: "77777777-7777-4777-8777-777777777777",
    parentRunId: run.id,
    workspaceId: smokeWorkspaceId,
  })
  let observationBatchRolledBack = false
  try {
    opened.ledger.recordObservations(rollbackRun.id, [
      observation("rollback", "field_current"),
      observation("rollback", "field_current"),
    ])
  } catch {
    observationBatchRolledBack = opened.ledger.getRunObservations(rollbackRun.id).length === 0
  }
  opened.ledger.failRun(rollbackRun.id)
  const backup = await opened.ledger.createVerifiedBackup()
  opened.ledger.close()

  const reopened = await openReady(databasePath)
  const baseline = reopened.ledger.getActiveBaseline(smokeWorkspaceId)
  reopened.ledger.close()

  check("journal_mode_is_delete", facts.journalMode === "delete", facts.journalMode)
  check("synchronous_is_full", facts.synchronous === "full", facts.synchronous)
  check("foreign_keys_enabled", facts.foreignKeys === true)
  check("trusted_schema_disabled", facts.trustedSchema === false)
  check(
    "schema_version_is_current",
    facts.schemaVersion === provenanceSchemaVersion,
    facts.schemaVersion,
  )
  check("backup_integrity_ok", backup.integrity === "ok" && backup.pageCount > 0, backup.pageCount)
  check("reopen_without_recovery", reopened.restoredFromBackup === false)
  check("committed_rows_survive_reopen", baseline?.observations.length === 3)
  check("baseline_points_at_committed_run", baseline?.run.id === run.id)
  check("transaction_batch_rolled_back", observationBatchRolledBack)
  check("no_hot_journal_after_close", !(await exists(`${databasePath}-journal`)))
  return {
    backup: { integrity: backup.integrity, pageCount: backup.pageCount, path: backup.backupPath },
    committedRunId: run.id,
    observationCount: baseline?.observations.length ?? 0,
    reopenedBaselineRunId: baseline?.run.id ?? null,
    runtimeFacts: facts,
  }
}

async function runCorruptionAndRecovery(databasePath, userDataPath) {
  const opened = await openReady(databasePath)
  opened.ledger.createWorkspace(workspaceInput(userDataPath))
  const older = await commitRun(opened.ledger, "22222222-2222-4222-8222-222222222222", null, "beef")
  await opened.ledger.createVerifiedBackup()
  const newer = await commitRun(
    opened.ledger,
    "33333333-3333-4333-8333-333333333333",
    older.id,
    "pork",
  )
  const rotated = await opened.ledger.createVerifiedBackup()
  const abandoned = opened.ledger.beginRun({
    id: "44444444-4444-4444-8444-444444444444",
    parentRunId: newer.id,
    workspaceId: smokeWorkspaceId,
  })
  opened.ledger.recordPublicationPhase({
    detail: "staging",
    phase: "prepared",
    runId: abandoned.id,
  })
  opened.ledger.recordPublicationPhase({
    detail: "published",
    phase: "published",
    runId: abandoned.id,
  })
  opened.ledger.close()

  const restarted = await openReady(databasePath)
  const interrupted = restarted.ledger.getInterruptedRuns(smokeWorkspaceId)
  const baselineAfterRestart = restarted.ledger.getActiveBaseline(smokeWorkspaceId)
  restarted.ledger.close()

  await writeFile(databasePath, "corrupt primary bytes")
  const recovered = await openReady(databasePath)
  const baselineAfterRestore = recovered.ledger.getActiveBaseline(smokeWorkspaceId)
  recovered.ledger.close()
  const quarantined = recovered.quarantinedPaths[0] ?? ""

  await writeFile(databasePath, "corrupt primary bytes again")
  await writeFile(provenanceBackupPath(databasePath), "corrupt current backup")
  await writeFile(provenancePreviousBackupPath(databasePath), "corrupt previous backup")
  const unresolved = await openProvenanceLedger({ databasePath })

  check(
    "interrupted_run_reported",
    interrupted.length === 1 && interrupted[0]?.run.id === abandoned.id,
  )
  check("interrupted_last_phase_published", interrupted[0]?.lastPhase === "published")
  check("pending_run_never_advanced_baseline", baselineAfterRestart?.run.id === newer.id)
  check("rotation_kept_previous_generation", rotated.previousPath !== null)
  check("corrupt_primary_restored_from_backup", recovered.restoredFromBackup === true)
  check("restored_generation_is_current", recovered.restoredGeneration === "current")
  check(
    "quarantine_preserved_corrupt_bytes",
    (await readText(quarantined)) === "corrupt primary bytes",
  )
  check("restored_baseline_is_last_committed_run", baselineAfterRestore?.run.id === newer.id)
  check("no_valid_backup_requires_recovery", unresolved.kind === "recovery_required")
  check(
    "recovery_reason_is_corrupt_no_valid_backup",
    unresolved.kind === "recovery_required" && unresolved.reason === "corrupt_no_valid_backup",
  )
  check(
    "corrupt_backups_are_not_deleted",
    (await readText(provenanceBackupPath(databasePath))) === "corrupt current backup" &&
      (await readText(provenancePreviousBackupPath(databasePath))) === "corrupt previous backup",
  )
  return {
    baselineAfterRestart: baselineAfterRestart?.run.id ?? null,
    baselineAfterRestore: baselineAfterRestore?.run.id ?? null,
    interruptedRuns: interrupted.map((entry) => ({
      id: entry.run.id,
      lastPhase: entry.lastPhase,
      status: entry.run.status,
    })),
    quarantinedPaths: [...recovered.quarantinedPaths, ...unresolved.quarantinedPaths],
    rotatedPreviousPath: rotated.previousPath,
    unresolvedReason: unresolved.kind === "recovery_required" ? unresolved.reason : null,
  }
}

async function readText(filePath) {
  return readFile(filePath, "utf8").catch(() => null)
}

async function exists(filePath) {
  return readdir(path.dirname(filePath)).then(
    (entries) => entries.includes(path.basename(filePath)),
    () => false,
  )
}

const scenarios = {
  "corruption-and-recovery": runCorruptionAndRecovery,
  "fresh-and-reopen": runFreshAndReopen,
}

async function main() {
  if (scenarios[scenario] === undefined) {
    throw new Error(`Usage: --scenario ${Object.keys(scenarios).join("|")}`)
  }
  if (evidenceDirectory === "") throw new Error("KINDMEAT_LEDGER_EVIDENCE_DIR is required")
  const userDataPath = await mkdtemp(path.join(tmpdir(), "kindmeat-ledger-smoke-"))
  if (electronApp !== null) {
    electronApp.setPath("userData", userDataPath)
    await electronApp.whenReady()
  }
  const resolvedUserData = electronApp?.getPath("userData") ?? userDataPath
  const databasePath = path.join(resolvedUserData, provenanceLedgerFileName)
  const startedAt = new Date().toISOString()
  let facts = null
  let failure = null
  try {
    check("user_data_path_is_isolated", resolvedUserData === userDataPath, resolvedUserData)
    check("database_outside_repository", !databasePath.startsWith(repositoryRoot), databasePath)
    facts = await scenarios[scenario](databasePath, resolvedUserData)
  } catch (error) {
    failure = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    check("scenario_completed_without_exception", false, failure)
  }
  const leftovers = await readdir(resolvedUserData).catch(() => [])
  rmSync(userDataPath, { force: true, recursive: true })
  process.once("exit", () => rmSync(userDataPath, { force: true, recursive: true }))
  const cleanup = {
    removedRoot: userDataPath,
    removedEntries: leftovers,
    rootRemoved: !existsSync(userDataPath),
  }
  check("temporary_state_removed", cleanup.rootRemoved === true)
  const passed = checks.every((entry) => entry.passed)
  await mkdir(evidenceDirectory, { recursive: true })
  await writeFile(
    path.join(evidenceDirectory, `${scenario}.json`),
    `${JSON.stringify(
      {
        checks,
        cleanup,
        databasePath,
        evidenceDirectory,
        facts,
        failure,
        finishedAt: new Date().toISOString(),
        result: passed ? "PASS" : "FAIL",
        runtime: {
          arch: process.arch,
          chrome: process.versions.chrome,
          electron: process.versions.electron,
          node: process.versions.node,
          platform: process.platform,
          sqlite: process.versions.sqlite,
          v8: process.versions.v8,
        },
        scenario,
        startedAt,
        userDataPath: resolvedUserData,
      },
      null,
      2,
    )}\n`,
    "utf8",
  )
  console.log(`${scenario}: ${passed ? "PASS" : "FAIL"} (${checks.length} checks)`)
  for (const entry of checks.filter((item) => !item.passed)) {
    console.error(`FAILED ${entry.label}: ${String(entry.detail)}`)
  }
  if (electronApp === null) {
    process.exitCode = passed ? 0 : 1
  } else {
    electronApp.exit(passed ? 0 : 1)
  }
}

main().catch((error) => {
  console.error(error)
  if (electronApp === null) {
    process.exitCode = 1
  } else {
    electronApp.exit(1)
  }
})
