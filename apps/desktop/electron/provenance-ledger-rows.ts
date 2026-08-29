import type { DatabaseSync } from "node:sqlite"
import { z } from "zod"
import {
  adoptionSettledStatuses,
  type LedgerAdoption,
  type LedgerInterruptedRun,
  type LedgerObservation,
  type LedgerRun,
  type LedgerWorkspace,
  observationRoles,
  type PreviousBackupRecovery,
  type PublicationPhase,
} from "./provenance-ledger-contracts.ts"

const RunRowSchema = z.object({
  id: z.string(),
  parent_run_id: z.string().nullable(),
  settled_at: z.string().nullable(),
  started_at: z.string(),
  status: z.enum(["pending", "committed", "failed", "interrupted"]),
  workspace_id: z.string(),
})
const ObservationRowSchema = z.object({
  byte_length: z.number(),
  content_sha256: z.string(),
  history_number: z.string().nullable(),
  label_key: z.string(),
  observed_at: z.string(),
  product_mapping_key: z.string().nullable(),
  relative_path: z.string(),
  role: z.enum(observationRoles),
  run_id: z.string(),
  structural_fingerprint: z.string().nullable(),
})
const AdoptionRowSchema = z.object({
  accepted_run_id: z.string().nullable(),
  adopted_at: z.string(),
  adopted_history_number: z.string(),
  field_sha256: z.string(),
  id: z.string(),
  label_key: z.string(),
  policy_version: z.number(),
  product_mapping_key: z.string(),
  provider: z.enum(["meatwatch_import", "mtrace_domestic"]),
  provider_verified_at: z.string(),
  relative_path: z.string(),
  resolved_xlsx_history_number: z.string().nullable(),
  slaughter_date: z.string(),
  slaughter_end_date: z.string().nullable(),
  source: z.enum(["app_recorded", "accepted_external"]),
  status: z.enum(["active", "superseded", ...adoptionSettledStatuses]),
  structural_fingerprint: z.string(),
  supersedes_id: z.string().nullable(),
  superseded_by_id: z.string().nullable(),
  workspace_id: z.string(),
})
const PhaseRowSchema = z.object({
  phase: z.enum(["prepared", "published", "archived", "rolled_back"]),
  phase_rank: z.number(),
})
const IdRowSchema = z.object({ id: z.string() })
const WorkspaceRowSchema = z.object({
  current_root: z.string(),
  current_root_identity: z.string(),
  id: z.string(),
  original_root: z.string(),
  original_root_identity: z.string(),
  output_root: z.string(),
  output_root_identity: z.string().nullable(),
})
const PreviousBackupRecoveryRowSchema = z.object({
  candidate_root: z.string().nullable(),
  candidate_root_identity: z.string().nullable(),
  restored_at: z.string(),
  workspace_id: z.string(),
})

export function readWorkspace(database: DatabaseSync, workspaceId: string): LedgerWorkspace | null {
  const row = database.prepare("SELECT * FROM workspaces WHERE id = ?").get(workspaceId)
  if (row === undefined) return null
  const workspace = WorkspaceRowSchema.parse(row)
  return {
    currentRoot: workspace.current_root,
    currentRootIdentity: workspace.current_root_identity,
    id: workspace.id,
    originalRoot: workspace.original_root,
    originalRootIdentity: workspace.original_root_identity,
    outputRoot: workspace.output_root,
    outputRootIdentity: workspace.output_root_identity,
  }
}

export function readPreviousBackupRecovery(
  database: DatabaseSync,
  workspaceId: string,
): PreviousBackupRecovery | null {
  const row = database
    .prepare("SELECT * FROM previous_backup_recovery WHERE workspace_id = ?")
    .get(workspaceId)
  if (row === undefined) return null
  const recovery = PreviousBackupRecoveryRowSchema.parse(row)
  return {
    candidateRoot: recovery.candidate_root,
    candidateRootIdentity: recovery.candidate_root_identity,
    restoredAt: recovery.restored_at,
    workspaceId: recovery.workspace_id,
  }
}

export function readRun(database: DatabaseSync, runId: string): LedgerRun | null {
  const row = database.prepare("SELECT * FROM runs WHERE id = ?").get(runId)
  return row === undefined ? null : toRun(RunRowSchema.parse(row))
}

export function readBaselineRun(database: DatabaseSync, workspaceId: string): LedgerRun | null {
  const row = database
    .prepare(
      `SELECT runs.* FROM workspaces
       JOIN runs ON runs.id = workspaces.active_baseline_run_id
       WHERE workspaces.id = ?`,
    )
    .get(workspaceId)
  return row === undefined ? null : toRun(RunRowSchema.parse(row))
}

export function readInterruptedRuns(
  database: DatabaseSync,
  workspaceId: string,
): readonly LedgerInterruptedRun[] {
  const rows = database
    .prepare(
      `SELECT * FROM runs WHERE workspace_id = ? AND status = 'interrupted'
       ORDER BY rowid`,
    )
    .all(workspaceId)
  return rows.map((row) => {
    const run = toRun(RunRowSchema.parse(row))
    return { lastPhase: readLatestPhase(database, run.id), run }
  })
}

export function readObservations(
  database: DatabaseSync,
  runId: string,
): readonly LedgerObservation[] {
  const rows = database
    .prepare("SELECT * FROM observations WHERE run_id = ? ORDER BY label_key, role")
    .all(runId)
  return rows.map((row) => {
    const observation = ObservationRowSchema.parse(row)
    return {
      byteLength: observation.byte_length,
      contentSha256: observation.content_sha256,
      historyNumber: observation.history_number,
      labelKey: observation.label_key,
      observedAt: observation.observed_at,
      productMappingKey: observation.product_mapping_key,
      relativePath: observation.relative_path,
      role: observation.role,
      runId: observation.run_id,
      structuralFingerprint: observation.structural_fingerprint,
    }
  })
}

export function readAdoption(database: DatabaseSync, adoptionId: string): LedgerAdoption | null {
  const row = database.prepare("SELECT * FROM history_adoptions WHERE id = ?").get(adoptionId)
  return row === undefined ? null : toAdoption(AdoptionRowSchema.parse(row))
}

export function readActiveAdoption(
  database: DatabaseSync,
  workspaceId: string,
  labelKey: string,
): LedgerAdoption | null {
  const row = database
    .prepare(
      `SELECT * FROM history_adoptions
       WHERE workspace_id = ? AND label_key = ? AND status = 'active'`,
    )
    .get(workspaceId, labelKey)
  return row === undefined ? null : toAdoption(AdoptionRowSchema.parse(row))
}

export function readActiveAdoptionId(
  database: DatabaseSync,
  workspaceId: string,
  labelKey: string,
): string | null {
  const row = database
    .prepare(
      `SELECT id FROM history_adoptions
       WHERE workspace_id = ? AND label_key = ? AND status = 'active'`,
    )
    .get(workspaceId, labelKey)
  return row === undefined ? null : IdRowSchema.parse(row).id
}

export function readLatestPhaseRank(database: DatabaseSync, runId: string): number | null {
  const row = latestPhaseRow(database, runId)
  return row === undefined ? null : PhaseRowSchema.parse(row).phase_rank
}

export function readLatestPhase(database: DatabaseSync, runId: string): PublicationPhase | null {
  const row = latestPhaseRow(database, runId)
  return row === undefined ? null : PhaseRowSchema.parse(row).phase
}

function latestPhaseRow(database: DatabaseSync, runId: string) {
  return database
    .prepare(
      `SELECT phase, phase_rank FROM publication_journal
       WHERE run_id = ? ORDER BY phase_rank DESC LIMIT 1`,
    )
    .get(runId)
}

function toRun(row: z.infer<typeof RunRowSchema>): LedgerRun {
  return {
    id: row.id,
    parentRunId: row.parent_run_id,
    settledAt: row.settled_at,
    startedAt: row.started_at,
    status: row.status,
    workspaceId: row.workspace_id,
  }
}

function toAdoption(row: z.infer<typeof AdoptionRowSchema>): LedgerAdoption {
  return {
    acceptedRunId: row.accepted_run_id,
    adoptedAt: row.adopted_at,
    adoptedHistoryNumber: row.adopted_history_number,
    fieldSha256: row.field_sha256,
    id: row.id,
    labelKey: row.label_key,
    policyVersion: row.policy_version,
    productMappingKey: row.product_mapping_key,
    provider: row.provider,
    providerVerifiedAt: row.provider_verified_at,
    relativePath: row.relative_path,
    resolvedXlsxHistoryNumber: row.resolved_xlsx_history_number,
    slaughterDate: row.slaughter_date,
    slaughterEndDate: row.slaughter_end_date,
    source: row.source,
    status: row.status,
    structuralFingerprint: row.structural_fingerprint,
    supersededById: row.superseded_by_id,
    supersedesId: row.supersedes_id,
    workspaceId: row.workspace_id,
  }
}
