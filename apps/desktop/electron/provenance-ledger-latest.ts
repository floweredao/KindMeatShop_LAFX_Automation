import type { DatabaseSync } from "node:sqlite"
import { z } from "zod"
import type { LedgerAdoption, LedgerHistoryCandidate } from "./provenance-ledger-contracts.ts"
import { readAdoption } from "./provenance-ledger-rows.ts"

const HistoryRowSchema = z.object({
  history_number: z.string().nullable(),
  product_mapping_key: z.string().nullable(),
  structural_fingerprint: z.string().nullable(),
})

/** Read only the latest applied label, never unrelated historical lots. */
export function readLatestPublishedHistory(
  database: DatabaseSync,
  workspaceId: string,
  labelKey: string,
): LedgerHistoryCandidate | null {
  const row = database
    .prepare(`
    SELECT observations.history_number, observations.product_mapping_key, observations.structural_fingerprint
    FROM observations JOIN runs ON runs.id = observations.run_id
    WHERE runs.workspace_id = ? AND runs.status = 'committed' AND observations.label_key = ?
      AND observations.role IN ('output_actual', 'field_current')
      AND runs.rowid > COALESCE((
        SELECT MAX(reset_run.rowid) FROM workspace_label_resets AS resets
        JOIN runs AS reset_run ON reset_run.id = resets.run_id
        WHERE resets.workspace_id = runs.workspace_id AND resets.label_key = observations.label_key
          AND reset_run.status = 'committed'
      ), 0)
    ORDER BY (observations.role = 'output_actual') DESC, runs.rowid DESC LIMIT 1
  `)
    .get(workspaceId, labelKey)
  if (row === undefined) return null
  const history = HistoryRowSchema.parse(row)
  return {
    historyNumber: history.history_number,
    productMappingKey: history.product_mapping_key,
    structuralFingerprint: history.structural_fingerprint,
  }
}

/** v1 absorption removed the active marker, not the accepted-history evidence. */
export function readLatestAcceptedAdoption(
  database: DatabaseSync,
  workspaceId: string,
  labelKey: string,
): LedgerAdoption | null {
  const row = database
    .prepare(`SELECT id FROM history_adoptions
    WHERE workspace_id = ? AND label_key = ? AND status IN ('active', 'absorbed')
    ORDER BY rowid DESC LIMIT 1`)
    .get(workspaceId, labelKey)
  return row === undefined
    ? null
    : readAdoption(database, z.object({ id: z.string() }).parse(row).id)
}
