import type { DatabaseSync } from "node:sqlite"
import { createManagedAuthorityStore } from "./managed-label-authority.ts"
import { createTemplateAuthorityStore } from "./managed-label-template-authority.ts"
import { insertAdoption } from "./provenance-ledger-adoptions.ts"
import {
  AdoptionSettlementSchema,
  type LedgerBaseline,
  LedgerError,
  type LedgerRun,
  type LedgerWorkspace,
  ObservationBatchSchema,
  type PreviousBackupRecovery,
  PreviousBackupRecoveryBindSchema,
  PublicationEntryInputSchema,
  PublishedRunCommitSchema,
  publicationPhaseRanks,
  RunInputSchema,
  WorkspaceInputSchema,
  WorkspaceMigrationCommitSchema,
} from "./provenance-ledger-contracts.ts"
import {
  readLatestAcceptedAdoption,
  readLatestPublishedHistory,
} from "./provenance-ledger-latest.ts"
import {
  readActiveAdoption,
  readAdoption,
  readBaselineRun,
  readInterruptedRuns,
  readLatestPhase,
  readLatestPhaseRank,
  readObservations,
  readPreviousBackupRecovery,
  readRun,
  readWorkspace,
} from "./provenance-ledger-rows.ts"
import { inLedgerTransaction } from "./provenance-ledger-transaction.ts"

const insertObservationSql = `INSERT INTO observations (
  run_id, label_key, role, relative_path, content_sha256, byte_length,
  structural_fingerprint, product_mapping_key, history_number, observed_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

export function markPendingRunsInterrupted(database: DatabaseSync, now: () => string): void {
  database
    .prepare("UPDATE runs SET status = 'interrupted', settled_at = ? WHERE status = 'pending'")
    .run(now())
}

export function createProvenanceStore(database: DatabaseSync, now: () => string) {
  const requireRun = (runId: string): LedgerRun => {
    const run = readRun(database, runId)
    if (run === null) throw new LedgerError(`Provenance run ${runId} is unknown`)
    return run
  }
  const settleRun = (runId: string, status: "committed" | "failed" | "interrupted"): void => {
    const settled = database
      .prepare("UPDATE runs SET status = ?, settled_at = ? WHERE id = ? AND status = 'pending'")
      .run(status, now(), runId)
    if (settled.changes !== 1) throw new LedgerError(`Provenance run ${runId} is not pending`)
  }
  const settleAbsorptions = (adoptionIds: readonly string[]): void => {
    for (const adoptionId of adoptionIds) {
      const settlement = AdoptionSettlementSchema.parse({ adoptionId, status: "absorbed" })
      const settled = database
        .prepare("UPDATE history_adoptions SET status = ? WHERE id = ? AND status = 'active'")
        .run(settlement.status, settlement.adoptionId)
      if (settled.changes !== 1) {
        throw new LedgerError(`Provenance adoption ${settlement.adoptionId} is not active`)
      }
    }
  }
  const commitRunState = (runId: string, adoptionIds: readonly string[]): LedgerRun => {
    inLedgerTransaction(database, () => {
      settleAbsorptions(adoptionIds)
      settleRun(runId, "committed")
      const advanced = database
        .prepare(
          `UPDATE workspaces SET active_baseline_run_id = ?
           WHERE id = (SELECT workspace_id FROM runs WHERE id = ?)`,
        )
        .run(runId, runId)
      if (advanced.changes !== 1) {
        throw new LedgerError(`Provenance run ${runId} did not advance exactly one baseline`)
      }
    })
    return requireRun(runId)
  }

  return {
    ...createManagedAuthorityStore(database, now),
    ...createTemplateAuthorityStore(database, now),
    beginRun: (input: unknown): LedgerRun => {
      const run = RunInputSchema.parse(input)
      database
        .prepare(
          `INSERT INTO runs (id, workspace_id, parent_run_id, status, started_at)
           VALUES (?, ?, ?, 'pending', ?)`,
        )
        .run(run.id, run.workspaceId, run.parentRunId, now())
      return requireRun(run.id)
    },
    commitRun: (runId: string): LedgerRun => commitRunState(runId, []),
    commitRunWithAbsorptions: (runId: string, adoptionIds: readonly string[]): LedgerRun =>
      commitRunState(runId, adoptionIds),
    commitPublishedRun: (input: unknown): LedgerRun => {
      const commit = PublishedRunCommitSchema.parse(input)
      inLedgerTransaction(database, () => {
        settleAbsorptions(commit.absorptionAdoptionIds)
        for (const adoption of commit.adoptions) {
          const published = database
            .prepare(
              `SELECT 1 FROM observations WHERE run_id = ? AND label_key = ? AND role = 'output_actual'
               AND history_number = ? AND content_sha256 = ? AND product_mapping_key = ? AND structural_fingerprint = ?`,
            )
            .get(
              commit.runId,
              adoption.labelKey,
              adoption.adoptedHistoryNumber,
              adoption.fieldSha256,
              adoption.productMappingKey,
              adoption.structuralFingerprint,
            )
          if (
            adoption.workspaceId !== commit.workspaceId ||
            adoption.acceptedRunId !== commit.runId ||
            published === undefined
          ) {
            throw new LedgerError(`Published run ${commit.runId} has an unverified adoption`)
          }
          insertAdoption(database, adoption, now())
        }
        const expectedFields = database
          .prepare(
            "SELECT COUNT(*) AS count FROM observations WHERE run_id = ? AND role = 'field_current'",
          )
          .get(commit.runId) as { count: number }
        const labelKeys = new Set(commit.fieldCurrentObservations.map((item) => item.labelKey))
        if (
          expectedFields.count !== commit.fieldCurrentObservations.length ||
          labelKeys.size !== commit.fieldCurrentObservations.length
        ) {
          throw new LedgerError(
            `Published run ${commit.runId} does not replace every field observation exactly once`,
          )
        }
        const replaceField = database.prepare(
          `UPDATE observations SET
             relative_path = ?, content_sha256 = ?, byte_length = ?,
             structural_fingerprint = ?, product_mapping_key = ?, history_number = ?,
             observed_at = ?
           WHERE run_id = ? AND label_key = ? AND role = 'field_current'`,
        )
        for (const observation of commit.fieldCurrentObservations) {
          const replaced = replaceField.run(
            observation.relativePath,
            observation.contentSha256,
            observation.byteLength,
            observation.structuralFingerprint,
            observation.productMappingKey,
            observation.historyNumber,
            now(),
            commit.runId,
            observation.labelKey,
          )
          if (replaced.changes !== 1) {
            throw new LedgerError(
              `Published run ${commit.runId} has an unknown field ${observation.labelKey}`,
            )
          }
        }
        settleRun(commit.runId, "committed")
        const advanced = database
          .prepare(
            `UPDATE workspaces SET
               current_root = ?, current_root_identity = ?, output_root_identity = ?,
               active_baseline_run_id = ?
             WHERE id = ? AND id = (SELECT workspace_id FROM runs WHERE id = ?)`,
          )
          .run(
            commit.currentRoot,
            commit.currentRootIdentity,
            commit.outputRootIdentity,
            commit.runId,
            commit.workspaceId,
            commit.runId,
          )
        if (advanced.changes !== 1) {
          throw new LedgerError(
            `Provenance run ${commit.runId} did not atomically advance workspace`,
          )
        }
        database
          .prepare("DELETE FROM previous_backup_recovery WHERE workspace_id = ?")
          .run(commit.workspaceId)
      })
      return requireRun(commit.runId)
    },
    commitWorkspaceMigration: (input: unknown): LedgerRun => {
      const migration = WorkspaceMigrationCommitSchema.parse(input)
      const { expected, replacement, runId } = migration
      if (expected.id !== replacement.id)
        throw new LedgerError("Workspace migration cannot change identity")
      inLedgerTransaction(database, () => {
        const run = requireRun(runId)
        const phase = readLatestPhase(database, runId)
        if (run.workspaceId !== expected.id || (phase !== "published" && phase !== "archived"))
          throw new LedgerError("Workspace migration publication is unverified")
        const changed = database
          .prepare(
            `UPDATE workspaces SET original_root = ?, original_root_identity = ?, current_root = ?, current_root_identity = ?, output_root = ?, output_root_identity = ?, active_baseline_run_id = ? WHERE id = ? AND original_root = ? AND original_root_identity = ? AND current_root = ? AND current_root_identity = ?`,
          )
          .run(
            replacement.originalRoot,
            replacement.originalRootIdentity,
            replacement.currentRoot,
            replacement.currentRootIdentity,
            replacement.outputRoot,
            replacement.outputRootIdentity,
            runId,
            expected.id,
            expected.originalRoot,
            expected.originalRootIdentity,
            expected.currentRoot,
            expected.currentRootIdentity,
          )
        if (changed.changes !== 1) throw new LedgerError("Workspace changed during migration")
        for (const labelKey of migration.resetLabelKeys) {
          database
            .prepare(
              "INSERT INTO workspace_label_resets (workspace_id, label_key, run_id) VALUES (?, ?, ?)",
            )
            .run(expected.id, labelKey, runId)
          database
            .prepare(
              "UPDATE history_adoptions SET status = 'invalidated' WHERE workspace_id = ? AND label_key = ? AND status IN ('active', 'absorbed')",
            )
            .run(expected.id, labelKey)
        }
        settleRun(runId, "committed")
      })
      return requireRun(runId)
    },
    createWorkspace: (input: unknown): LedgerWorkspace => {
      const workspace = WorkspaceInputSchema.parse(input)
      database
        .prepare(
          `INSERT INTO workspaces (
             id, original_root, original_root_identity, current_root, current_root_identity,
             output_root, output_root_identity, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             original_root = excluded.original_root,
             original_root_identity = excluded.original_root_identity,
             current_root = excluded.current_root,
             current_root_identity = excluded.current_root_identity,
             output_root = excluded.output_root,
             output_root_identity = excluded.output_root_identity`,
        )
        .run(
          workspace.id,
          workspace.originalRoot,
          workspace.originalRootIdentity,
          workspace.currentRoot,
          workspace.currentRootIdentity,
          workspace.outputRoot,
          workspace.outputRootIdentity,
          now(),
        )
      const created = readWorkspace(database, workspace.id)
      if (created === null) throw new LedgerError(`Provenance workspace ${workspace.id} was lost`)
      return created
    },
    failRun: (runId: string): LedgerRun => {
      settleRun(runId, "failed")
      return requireRun(runId)
    },
    getActiveAdoption: (workspaceId: string, labelKey: string) =>
      readActiveAdoption(database, workspaceId, labelKey),
    getActiveBaseline: (workspaceId: string): LedgerBaseline | null => {
      const run = readBaselineRun(database, workspaceId)
      return run === null ? null : { observations: readObservations(database, run.id), run }
    },
    getAdoption: (adoptionId: string) => readAdoption(database, adoptionId),
    getLatestAcceptedAdoption: (workspaceId: string, labelKey: string) =>
      readLatestAcceptedAdoption(database, workspaceId, labelKey),
    getLatestPublishedHistory: (workspaceId: string, labelKey: string) =>
      readLatestPublishedHistory(database, workspaceId, labelKey),
    getInterruptedRuns: (workspaceId: string) => readInterruptedRuns(database, workspaceId),
    getPublicationPhase: (runId: string) => readLatestPhase(database, runId),
    getPublicationEntry: (runId: string) => {
      const row = database
        .prepare(
          "SELECT phase, detail FROM publication_journal WHERE run_id = ? ORDER BY phase_rank DESC LIMIT 1",
        )
        .get(runId)
      return row === undefined ? null : PublicationEntryInputSchema.parse({ ...row, runId })
    },
    getPreviousBackupRecovery: (workspaceId: string) =>
      readPreviousBackupRecovery(database, workspaceId),
    getRun: (runId: string) => readRun(database, runId),
    getRunObservations: (runId: string) => readObservations(database, runId),
    getWorkspace: (workspaceId: string) => readWorkspace(database, workspaceId),
    getWorkspaceForOriginalRoot: (originalRoot: string): LedgerWorkspace | null => {
      const rows = database
        .prepare(`SELECT id FROM workspaces WHERE original_root = ?
          OR id IN (SELECT workspace_id FROM managed_label_roots WHERE active_root = ?)`)
        .all(originalRoot, originalRoot)
      if (rows.length > 1) throw new LedgerError("Multiple workspaces claim one original root")
      return rows[0] === undefined
        ? null
        : readWorkspace(database, WorkspaceInputSchema.pick({ id: true }).parse(rows[0]).id)
    },
    interruptRun: (runId: string): LedgerRun => {
      settleRun(runId, "interrupted")
      return requireRun(runId)
    },
    recordObservations: (runId: string, observations: unknown): number => {
      const batch = ObservationBatchSchema.parse(observations)
      const statement = database.prepare(insertObservationSql)
      inLedgerTransaction(database, () => {
        for (const observation of batch) {
          statement.run(
            runId,
            observation.labelKey,
            observation.role,
            observation.relativePath,
            observation.contentSha256,
            observation.byteLength,
            observation.structuralFingerprint,
            observation.productMappingKey,
            observation.historyNumber,
            now(),
          )
        }
      })
      return batch.length
    },
    recordPublicationPhase: (input: unknown): void => {
      const entry = PublicationEntryInputSchema.parse(input)
      const rank = publicationPhaseRanks[entry.phase]
      const recordedRank = readLatestPhaseRank(database, entry.runId)
      if (recordedRank !== null && recordedRank >= rank) {
        throw new LedgerError(
          `Publication phase ${entry.phase} does not advance run ${entry.runId}`,
        )
      }
      database
        .prepare(
          `INSERT INTO publication_journal (run_id, phase, phase_rank, detail, recorded_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(entry.runId, entry.phase, rank, entry.detail, now())
    },
    bindPreviousBackupRecovery: (input: unknown): PreviousBackupRecovery => {
      const binding = PreviousBackupRecoveryBindSchema.parse(input)
      inLedgerTransaction(database, () => {
        const workspace = database
          .prepare(
            `SELECT id FROM workspaces
             WHERE id = ? AND original_root_identity = ?
               AND current_root = ? AND current_root_identity = ?`,
          )
          .get(
            binding.workspaceId,
            binding.expectedOriginalRootIdentity,
            binding.expectedCurrentRoot,
            binding.expectedCurrentRootIdentity,
          )
        if (workspace === undefined) {
          throw new LedgerError(
            `Previous-backup workspace ${binding.workspaceId} cannot be reanchored`,
          )
        }
        const capability = database
          .prepare(
            `UPDATE previous_backup_recovery SET
               candidate_root = ?, candidate_root_identity = ?
             WHERE workspace_id = ?
               AND candidate_root IS NULL AND candidate_root_identity IS NULL`,
          )
          .run(binding.candidateRoot, binding.candidateRootIdentity, binding.workspaceId)
        if (capability.changes !== 1) {
          throw new LedgerError(`Previous-backup recovery ${binding.workspaceId} is unavailable`)
        }
      })
      const recovery = readPreviousBackupRecovery(database, binding.workspaceId)
      if (recovery === null) {
        throw new LedgerError(`Previous-backup recovery ${binding.workspaceId} was lost`)
      }
      return recovery
    },
  }
}
