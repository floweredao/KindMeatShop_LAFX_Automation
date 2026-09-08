import type { DatabaseSync } from "node:sqlite"
import {
  AdoptionInputSchema,
  AdoptionSettlementSchema,
  type LedgerAdoption,
  type LedgerAdoptionInput,
  LedgerError,
} from "./provenance-ledger-contracts.ts"
import { readActiveAdoptionId, readAdoption } from "./provenance-ledger-rows.ts"
import { inLedgerTransaction } from "./provenance-ledger-transaction.ts"

const insertAdoptionSql = `INSERT INTO history_adoptions (
  id, workspace_id, label_key, relative_path, structural_fingerprint, field_sha256,
  adopted_history_number, product_mapping_key, resolved_xlsx_history_number, provider,
  provider_verified_at, slaughter_date, slaughter_end_date, policy_version, source, status,
  accepted_run_id, supersedes_id, superseded_by_id, adopted_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, NULL, ?)`

/** Caller owns the transaction so publication and adoption advance atomically. */
export function insertAdoption(
  database: DatabaseSync,
  adoption: LedgerAdoptionInput,
  adoptedAt: string,
): void {
  const supersedesId = readActiveAdoptionId(database, adoption.workspaceId, adoption.labelKey)
  if (supersedesId !== null) {
    database
      .prepare(
        `UPDATE history_adoptions SET status = 'superseded', superseded_by_id = ?
         WHERE id = ?`,
      )
      .run(adoption.id, supersedesId)
  }
  database
    .prepare(insertAdoptionSql)
    .run(
      adoption.id,
      adoption.workspaceId,
      adoption.labelKey,
      adoption.relativePath,
      adoption.structuralFingerprint,
      adoption.fieldSha256,
      adoption.adoptedHistoryNumber,
      adoption.productMappingKey,
      adoption.resolvedXlsxHistoryNumber,
      adoption.provider,
      adoption.providerVerifiedAt,
      adoption.slaughterDate,
      adoption.slaughterEndDate,
      adoption.policyVersion,
      adoption.source,
      adoption.acceptedRunId,
      supersedesId,
      adoptedAt,
    )
}

export function createAdoptionCommands(database: DatabaseSync, now: () => string) {
  const requireAdoption = (adoptionId: string): LedgerAdoption => {
    const stored = readAdoption(database, adoptionId)
    if (stored === null) throw new LedgerError(`Provenance adoption ${adoptionId} is unknown`)
    return stored
  }

  return {
    adoptHistory: (input: unknown): LedgerAdoption => {
      const adoption = AdoptionInputSchema.parse(input)
      inLedgerTransaction(database, () => {
        insertAdoption(database, adoption, now())
      })
      return requireAdoption(adoption.id)
    },
    settleAdoption: (input: unknown): LedgerAdoption => {
      const settlement = AdoptionSettlementSchema.parse(input)
      const settled = database
        .prepare("UPDATE history_adoptions SET status = ? WHERE id = ? AND status = 'active'")
        .run(settlement.status, settlement.adoptionId)
      if (settled.changes !== 1) {
        throw new LedgerError(`Provenance adoption ${settlement.adoptionId} is not active`)
      }
      return requireAdoption(settlement.adoptionId)
    },
  }
}
