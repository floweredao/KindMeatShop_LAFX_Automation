import { randomUUID } from "node:crypto"
import type { DatabaseSync } from "node:sqlite"
import { z } from "zod"
import {
  applyAuthoritySnapshot,
  captureAuthority,
  ManagedAuthoritySnapshotSchema,
} from "./managed-label-authority.ts"
import { LedgerError, ObservationInputSchema } from "./provenance-ledger-contracts.ts"
import {
  readLatestAcceptedAdoption,
  readLatestPublishedHistory,
} from "./provenance-ledger-latest.ts"
import {
  readBaselineRun,
  readObservations,
  readRun,
  readWorkspace,
} from "./provenance-ledger-rows.ts"
import { inLedgerTransaction } from "./provenance-ledger-transaction.ts"

const RegisteredLabelSchema = z.strictObject({
  kind: z.enum(["changed", "new"]),
  labelKey: z.string().min(1).max(200),
  relativePath: ObservationInputSchema.shape.relativePath,
})
const RegisterTemplateSchema = z.strictObject({
  runId: z.string().min(1),
  workspaceId: z.string().min(1),
  expectedOriginalRoot: z.string().min(1),
  originalRoot: z.string().min(1),
  originalRootIdentity: z.string().min(1),
  labels: z
    .array(
      RegisteredLabelSchema.extend({
        byteLength: ObservationInputSchema.shape.byteLength,
        contentSha256: ObservationInputSchema.shape.contentSha256,
        historyNumber: z.string().min(1).max(100).nullable(),
        structuralFingerprint: z.string().min(1).max(600).nullable(),
      }),
    )
    .min(1),
})
const UndoTemplateSchema = z.strictObject({
  runId: z.string().min(1),
  workspaceId: z.string().min(1),
})
const VersionRowSchema = z.object({
  run_id: z.string(),
  created_at: z.string(),
  original_root: z.string(),
  previous_original_root: z.string(),
  previous_original_root_identity: z.string(),
  registered_json: z.string(),
  previous_authority_json: z.string(),
})

export type ManagedTemplateVersion = {
  readonly createdAt: string
  readonly labels: readonly z.infer<typeof RegisteredLabelSchema>[]
  readonly originalRoot: string
  readonly previousOriginalRoot: string
  readonly previousOriginalRootIdentity: string
  readonly runId: string
}

const insertObservationSql = `INSERT INTO observations (
  run_id, label_key, role, relative_path, content_sha256, byte_length,
  structural_fingerprint, product_mapping_key, history_number, observed_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

function latestVersionRow(database: DatabaseSync, workspaceId: string) {
  const row = database
    .prepare(`SELECT * FROM managed_template_versions
    WHERE workspace_id = ? AND undone_run_id IS NULL ORDER BY rowid DESC LIMIT 1`)
    .get(workspaceId)
  return row === undefined ? null : VersionRowSchema.parse(row)
}

function requirePendingRun(database: DatabaseSync, runId: string, workspaceId: string): void {
  const run = readRun(database, runId)
  if (run?.status !== "pending" || run.workspaceId !== workspaceId)
    throw new LedgerError("Template run is not pending in this workspace")
}

/**
 * A template registration copies the template into a new version; the old version and every
 * ledger record stay. Registered labels keep their adopted history under the new layout, and
 * the pre-registration authority is stored so the latest registration can be undone exactly.
 */
export function createTemplateAuthorityStore(database: DatabaseSync, now: () => string) {
  return {
    registerManagedTemplate: (input: unknown): void => {
      const request = RegisterTemplateSchema.parse(input)
      const paths = request.labels.map((label) => label.relativePath)
      if (new Set(paths).size !== paths.length)
        throw new LedgerError("Template registration repeats a label")
      inLedgerTransaction(database, () => {
        requirePendingRun(database, request.runId, request.workspaceId)
        const workspace = readWorkspace(database, request.workspaceId)
        if (workspace === null || workspace.originalRoot !== request.expectedOriginalRoot)
          throw new LedgerError("Template changed before registration")
        const baseline = readBaselineRun(database, request.workspaceId)
        if (baseline === null) throw new LedgerError("Template registration needs a baseline")
        const before = captureAuthority(database, request.workspaceId, paths)
        const registeredKeys = new Set(request.labels.map((label) => label.labelKey))
        const current = readObservations(database, baseline.id).filter(
          (item) => item.role === "original" || item.role === "field_current",
        )
        const insert = (
          item: Omit<z.infer<typeof ObservationInputSchema>, "role">,
          role: "original" | "field_current",
        ) =>
          database
            .prepare(insertObservationSql)
            .run(
              request.runId,
              item.labelKey,
              role,
              item.relativePath,
              item.contentSha256,
              item.byteLength,
              item.structuralFingerprint,
              item.productMappingKey,
              item.historyNumber,
              now(),
            )
        for (const item of current.filter((entry) => !registeredKeys.has(entry.labelKey)))
          insert(item, item.role === "original" ? "original" : "field_current")
        for (const label of request.labels) {
          const prior = current.filter((item) => item.labelKey === label.labelKey)
          const productMappingKey =
            prior.find((item) => item.role === "field_current")?.productMappingKey ??
            prior.find((item) => item.role === "original")?.productMappingKey ??
            null
          const observation = { ...label, productMappingKey }
          insert(observation, "original")
          insert(observation, "field_current")
          if (label.kind !== "changed" || label.structuralFingerprint === null) continue
          const latest = readLatestPublishedHistory(database, request.workspaceId, label.labelKey)
          if (latest !== null)
            database
              .prepare(`INSERT INTO managed_label_authority (workspace_id, label_key, run_id, latest_json)
              VALUES (?, ?, ?, ?) ON CONFLICT (workspace_id, label_key)
              DO UPDATE SET run_id = excluded.run_id, latest_json = excluded.latest_json`)
              .run(
                request.workspaceId,
                label.labelKey,
                request.runId,
                JSON.stringify({ ...latest, structuralFingerprint: label.structuralFingerprint }),
              )
          const adoption = readLatestAcceptedAdoption(database, request.workspaceId, label.labelKey)
          if (adoption === null) continue
          const carriedId = randomUUID()
          database
            .prepare(`UPDATE history_adoptions SET status = 'superseded', superseded_by_id = ?
            WHERE id = ?`)
            .run(carriedId, adoption.id)
          database
            .prepare(`INSERT INTO history_adoptions (
              id, workspace_id, label_key, relative_path, structural_fingerprint, field_sha256,
              adopted_history_number, product_mapping_key, resolved_xlsx_history_number, provider,
              provider_verified_at, slaughter_date, slaughter_end_date, policy_version, source,
              status, accepted_run_id, supersedes_id, superseded_by_id, adopted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`)
            .run(
              carriedId,
              adoption.workspaceId,
              adoption.labelKey,
              adoption.relativePath,
              label.structuralFingerprint,
              label.contentSha256,
              adoption.adoptedHistoryNumber,
              adoption.productMappingKey,
              adoption.resolvedXlsxHistoryNumber,
              adoption.provider,
              adoption.providerVerifiedAt,
              adoption.slaughterDate,
              adoption.slaughterEndDate,
              adoption.policyVersion,
              adoption.source,
              adoption.status,
              request.runId,
              adoption.id,
              now(),
            )
        }
        database
          .prepare(`INSERT INTO managed_template_versions (
            run_id, workspace_id, original_root, original_root_identity, previous_original_root,
            previous_original_root_identity, registered_json, previous_authority_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(
            request.runId,
            request.workspaceId,
            request.originalRoot,
            request.originalRootIdentity,
            workspace.originalRoot,
            workspace.originalRootIdentity,
            JSON.stringify(
              request.labels.map(({ kind, labelKey, relativePath }) => ({
                kind,
                labelKey,
                relativePath,
              })),
            ),
            JSON.stringify(before),
            now(),
          )
        database
          .prepare(`UPDATE workspaces SET original_root = ?, original_root_identity = ?,
          active_baseline_run_id = ? WHERE id = ?`)
          .run(
            request.originalRoot,
            request.originalRootIdentity,
            request.runId,
            request.workspaceId,
          )
        database
          .prepare("UPDATE runs SET status = 'committed', settled_at = ? WHERE id = ?")
          .run(now(), request.runId)
      })
    },
    undoManagedTemplate: (input: unknown): void => {
      const request = UndoTemplateSchema.parse(input)
      inLedgerTransaction(database, () => {
        requirePendingRun(database, request.runId, request.workspaceId)
        const version = latestVersionRow(database, request.workspaceId)
        const workspace = readWorkspace(database, request.workspaceId)
        if (version === null || workspace?.originalRoot !== version.original_root)
          throw new LedgerError("No current template registration to undo")
        const labels = z.array(RegisteredLabelSchema).parse(JSON.parse(version.registered_json))
        applyAuthoritySnapshot(database, now, {
          originals: "snapshot",
          relativePaths: labels.map((label) => label.relativePath),
          runId: request.runId,
          snapshot: ManagedAuthoritySnapshotSchema.parse(
            JSON.parse(version.previous_authority_json),
          ),
        })
        database
          .prepare(
            "UPDATE workspaces SET original_root = ?, original_root_identity = ? WHERE id = ?",
          )
          .run(
            version.previous_original_root,
            version.previous_original_root_identity,
            request.workspaceId,
          )
        database
          .prepare("UPDATE managed_template_versions SET undone_run_id = ? WHERE run_id = ?")
          .run(request.runId, version.run_id)
      })
    },
    getLatestTemplateVersion: (workspaceId: string): ManagedTemplateVersion | null => {
      const row = latestVersionRow(database, workspaceId)
      return row === null
        ? null
        : {
            createdAt: row.created_at,
            labels: z.array(RegisteredLabelSchema).parse(JSON.parse(row.registered_json)),
            originalRoot: row.original_root,
            previousOriginalRoot: row.previous_original_root,
            previousOriginalRootIdentity: row.previous_original_root_identity,
            runId: row.run_id,
          }
    },
  }
}
