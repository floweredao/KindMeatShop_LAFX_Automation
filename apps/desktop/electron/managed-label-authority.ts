import type { DatabaseSync } from "node:sqlite"
import { z } from "zod"
import {
  ActiveRootRebindSchema,
  EnrollmentSchema,
  type ManagedAuthoritySnapshot,
  ManagedAuthoritySnapshotSchema,
  type ManagedOperation,
  ManagedOperationSchema,
  RestoreSchema,
} from "./managed-label-authority-schemas.ts"
import { LedgerError } from "./provenance-ledger-contracts.ts"
import { readLatestPublishedHistory } from "./provenance-ledger-latest.ts"
import {
  readAdoption,
  readBaselineRun,
  readObservations,
  readRun,
} from "./provenance-ledger-rows.ts"
import { inLedgerTransaction } from "./provenance-ledger-transaction.ts"
import { labelKeyFor } from "./provenance-validation-observations.ts"

export {
  type ManagedAuthoritySnapshot,
  ManagedAuthoritySnapshotSchema,
  ManagedHistorySchema,
  type ManagedOperation,
  ManagedOperationSchema,
} from "./managed-label-authority-schemas.ts"

export function captureAuthority(
  database: DatabaseSync,
  workspaceId: string,
  relativePaths: readonly string[],
): ManagedAuthoritySnapshot {
  const baseline = readBaselineRun(database, workspaceId)
  const observations = baseline === null ? [] : readObservations(database, baseline.id)
  return ManagedAuthoritySnapshotSchema.parse({
    workspaceId,
    labels: relativePaths.map((relativePath) => {
      const entries = observations.filter((item) => item.relativePath === relativePath)
      const labelKey = entries[0]?.labelKey ?? labelKeyFor(relativePath)
      const adoptions = database
        .prepare("SELECT id FROM history_adoptions WHERE workspace_id = ? AND label_key = ?")
        .all(workspaceId, labelKey)
        .map((row) => readAdoption(database, z.object({ id: z.string() }).parse(row).id))
      return {
        relativePath,
        labelKey,
        observations: entries.map(({ observedAt: _time, runId: _run, ...entry }) => entry),
        latestPublished: readLatestPublishedHistory(database, workspaceId, labelKey),
        adoptions,
      }
    }),
  })
}

/**
 * Writes the scoped labels' authority into a pending run and makes it the baseline. The caller
 * owns the transaction. `current` keeps today's template anchors: a backup never moves the
 * registered template. `snapshot` is only for undoing a template registration.
 */
export function applyAuthoritySnapshot(
  database: DatabaseSync,
  now: () => string,
  input: {
    readonly originals: "current" | "snapshot"
    readonly relativePaths: readonly string[]
    readonly runId: string
    readonly snapshot: ManagedAuthoritySnapshot
  },
): void {
  const { runId, snapshot, relativePaths } = input
  const scope = new Set(relativePaths)
  const run = readRun(database, runId)
  if (run?.status !== "pending" || run.workspaceId !== snapshot.workspaceId)
    throw new LedgerError("Restore run is not pending in this workspace")
  const baseline = readBaselineRun(database, snapshot.workspaceId)
  const current = baseline === null ? [] : readObservations(database, baseline.id)
  const retained = current.filter((item) => !scope.has(item.relativePath))
  const restored = snapshot.labels.filter((label) => scope.has(label.relativePath))
  const anchors =
    input.originals === "current"
      ? current.filter((item) => item.role === "original" && scope.has(item.relativePath))
      : []
  const anchoredKeys = new Set(anchors.map((item) => item.labelKey))
  const observations = [
    ...retained,
    ...restored.flatMap((label) =>
      label.observations.filter(
        (observation) => observation.role !== "original" || !anchoredKeys.has(observation.labelKey),
      ),
    ),
    ...anchors,
  ].filter((item) => item.role === "original" || item.role === "field_current")
  for (const item of observations) {
    database
      .prepare(`INSERT INTO observations (
      run_id, label_key, role, relative_path, content_sha256, byte_length,
      structural_fingerprint, product_mapping_key, history_number, observed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        runId,
        item.labelKey,
        item.role,
        item.relativePath,
        item.contentSha256,
        item.byteLength,
        item.structuralFingerprint,
        item.productMappingKey,
        item.historyNumber,
        now(),
      )
  }
  for (const label of restored) {
    database
      .prepare(`INSERT INTO managed_label_authority (workspace_id, label_key, run_id, latest_json)
      VALUES (?, ?, ?, ?) ON CONFLICT (workspace_id, label_key)
      DO UPDATE SET run_id = excluded.run_id, latest_json = excluded.latest_json`)
      .run(snapshot.workspaceId, label.labelKey, runId, JSON.stringify(label.latestPublished))
    database
      .prepare(`UPDATE history_adoptions SET status = 'invalidated', superseded_by_id = NULL
      WHERE workspace_id = ? AND label_key = ?`)
      .run(snapshot.workspaceId, label.labelKey)
    for (const adoption of label.adoptions) {
      if (adoption.workspaceId !== snapshot.workspaceId || adoption.labelKey !== label.labelKey)
        throw new LedgerError("Adoption is outside the restore scope")
      const changed = database
        .prepare(`UPDATE history_adoptions
        SET status = ?, supersedes_id = ?, superseded_by_id = ?
        WHERE id = ? AND workspace_id = ? AND label_key = ?`)
        .run(
          adoption.status,
          adoption.supersedesId,
          adoption.supersededById,
          adoption.id,
          snapshot.workspaceId,
          label.labelKey,
        )
      if (changed.changes !== 1) throw new LedgerError("Historical adoption is missing")
    }
  }
  database
    .prepare("UPDATE workspaces SET active_baseline_run_id = ? WHERE id = ?")
    .run(runId, snapshot.workspaceId)
  database
    .prepare("UPDATE runs SET status = 'committed', settled_at = ? WHERE id = ?")
    .run(now(), runId)
}

/** Restores authority in this workspace only. Historical verification dates are never rewritten. */
export function createManagedAuthorityStore(database: DatabaseSync, now: () => string) {
  return {
    recordManagedOperation: (input: unknown): void => {
      const operation = ManagedOperationSchema.parse(input)
      if (operation.operationId !== operation.receipt.operationId)
        throw new LedgerError("Managed receipt has a different operation ID")
      database
        .prepare(`INSERT INTO managed_label_operations
        (operation_id, workspace_id, receipt_json, metadata_json, created_at, resolved)
        VALUES (?, ?, ?, ?, ?, 0)`)
        .run(
          operation.operationId,
          operation.workspaceId,
          JSON.stringify(operation.receipt),
          operation.metadata,
          operation.createdAt,
        )
    },
    getManagedOperations: (workspaceId: string): readonly ManagedOperation[] =>
      database
        .prepare(`SELECT * FROM managed_label_operations WHERE workspace_id = ?
        ORDER BY rowid DESC`)
        .all(workspaceId)
        .map((raw) => {
          const row = z
            .object({
              operation_id: z.string(),
              workspace_id: z.string(),
              receipt_json: z.string(),
              metadata_json: z.string(),
              created_at: z.string(),
              resolved: z.number(),
              retired: z.number(),
            })
            .parse(raw)
          return ManagedOperationSchema.parse({
            operationId: row.operation_id,
            workspaceId: row.workspace_id,
            receipt: JSON.parse(row.receipt_json),
            metadata: row.metadata_json,
            createdAt: row.created_at,
            resolved: row.resolved === 1,
            retired: row.retired === 1,
          })
        }),
    resolveManagedOperation: (operationId: string): void => {
      database
        .prepare("UPDATE managed_label_operations SET resolved = 1 WHERE operation_id = ?")
        .run(operationId)
    },
    retireManagedOperation: (operationId: string): void => {
      const removed = database
        .prepare(`UPDATE managed_label_operations SET retired = 1
        WHERE operation_id = ? AND resolved = 1
        AND operation_id IN (SELECT id FROM runs WHERE status = 'committed')`)
        .run(operationId)
      if (removed.changes !== 1) throw new LedgerError("Cannot prune unresolved managed evidence")
    },
    captureLabelAuthority: (
      workspaceId: string,
      relativePaths: readonly string[],
    ): ManagedAuthoritySnapshot => captureAuthority(database, workspaceId, relativePaths),
    restoreLabelAuthority: (input: unknown): void => {
      const { runId, snapshot, relativePaths } = RestoreSchema.parse(input)
      const scope = new Set(relativePaths)
      if (
        scope.size !== relativePaths.length ||
        relativePaths.some((path) => !snapshot.labels.some((label) => label.relativePath === path))
      )
        throw new LedgerError("Restore scope is not in the authority snapshot")
      inLedgerTransaction(database, () => {
        applyAuthoritySnapshot(database, now, {
          originals: "current",
          relativePaths,
          runId,
          snapshot,
        })
      })
    },
    enrollManagedWorkspace: (input: unknown): void => {
      const { workspace, activeRoot, runId } = EnrollmentSchema.parse(input)
      inLedgerTransaction(database, () => {
        const run = readRun(database, runId)
        if (run?.status !== "pending" || run.workspaceId !== workspace.id)
          throw new LedgerError("Managed enrollment run is not pending")
        database
          .prepare(`UPDATE workspaces SET original_root = ?, original_root_identity = ?,
          current_root = ?, current_root_identity = ?, output_root = ?, output_root_identity = ?
          WHERE id = ?`)
          .run(
            workspace.originalRoot,
            workspace.originalRootIdentity,
            workspace.currentRoot,
            workspace.currentRootIdentity,
            workspace.outputRoot,
            workspace.outputRootIdentity,
            workspace.id,
          )
        database
          .prepare("INSERT INTO managed_label_roots (workspace_id, active_root) VALUES (?, ?)")
          .run(workspace.id, activeRoot)
        database
          .prepare(`UPDATE workspaces SET active_baseline_run_id = ?
          WHERE id = ? AND active_baseline_run_id IS NULL`)
          .run(runId, workspace.id)
        database
          .prepare("UPDATE runs SET status = 'committed', settled_at = ? WHERE id = ?")
          .run(now(), runId)
      })
    },
    /**
     * Follows a managed label folder that staff replaced or re-copied at its registered path. The
     * template, backups and history stay with the workspace; only the live folder binding moves.
     */
    rebindManagedActiveRoot: (input: unknown): void => {
      const { workspaceId, expected, replacement } = ActiveRootRebindSchema.parse(input)
      const changed = database
        .prepare(`UPDATE workspaces SET current_root = ?, current_root_identity = ?,
          output_root_identity = ?
          WHERE id = ? AND current_root = ? AND current_root_identity = ?
          AND id IN (SELECT workspace_id FROM managed_label_roots WHERE active_root = ?)`)
        .run(
          replacement.currentRoot,
          replacement.currentRootIdentity,
          replacement.currentRootIdentity,
          workspaceId,
          expected.currentRoot,
          expected.currentRootIdentity,
          replacement.currentRoot,
        )
      if (changed.changes !== 1) throw new LedgerError("Managed label folder changed during rebind")
    },
  }
}
