import { mkdir } from "node:fs/promises"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { z } from "zod"
import { createAdoptionCommands } from "./provenance-ledger-adoptions.ts"
import {
  createVerifiedBackup,
  isCorruptDatabaseError,
  provenanceBackupPath,
  provenancePreviousBackupPath,
  quarantineCorruptDatabase,
  restoreFromVerifiedBackup,
} from "./provenance-ledger-backup.ts"
import {
  type LedgerBackupGeneration,
  type LedgerOpenResult,
  type LedgerRuntimeFacts,
  type ProvenanceLedger,
  provenanceSchemaVersion,
} from "./provenance-ledger-contracts.ts"
import {
  prepareProvenanceSchema,
  readSchemaColumns,
  readSchemaVersion,
} from "./provenance-ledger-schema.ts"
import { createProvenanceStore, markPendingRunsInterrupted } from "./provenance-ledger-store.ts"

export type * from "./provenance-ledger-contracts.ts"
export { provenanceBackupPath, provenancePreviousBackupPath, provenanceSchemaVersion }

export const provenanceLedgerFileName = "label-provenance.sqlite3"

/** Returns an idempotent shutdown callback safe for multiple Electron quit events. */
export function createLedgerCloser(ledger: Pick<ProvenanceLedger, "close">): () => void {
  let open = true
  return () => {
    if (!open) return
    open = false
    ledger.close()
  }
}

const synchronousLabels: Record<number, string> = { 0: "off", 1: "normal", 2: "full", 3: "extra" }
const PragmaNumberSchema = z.object({ value: z.number() })
const PragmaTextSchema = z.object({ value: z.string() })

type OpenLedgerOptions = {
  readonly databasePath: string
  readonly now?: () => string
}
type OpenContext = {
  readonly databasePath: string
  readonly now: () => string
  readonly quarantinedPaths: readonly string[]
  readonly restoredGeneration: LedgerBackupGeneration | null
}

export async function openProvenanceLedger(options: OpenLedgerOptions): Promise<LedgerOpenResult> {
  const now = options.now ?? (() => new Date().toISOString())
  const databasePath = options.databasePath
  await mkdir(path.dirname(databasePath), { recursive: true })
  const healthy = openCheckedDatabase(databasePath)
  if (healthy !== null) {
    return buildLedger(healthy, {
      databasePath,
      now,
      quarantinedPaths: [],
      restoredGeneration: null,
    })
  }
  const quarantinedPaths = await quarantineCorruptDatabase(databasePath, now)
  const restoredGeneration = await restoreFromVerifiedBackup(databasePath, now)
  const restored = restoredGeneration === null ? null : openCheckedDatabase(databasePath)
  if (restored === null || restoredGeneration === null) {
    return { kind: "recovery_required", quarantinedPaths, reason: "corrupt_no_valid_backup" }
  }
  return buildLedger(restored, { databasePath, now, quarantinedPaths, restoredGeneration })
}

function openCheckedDatabase(databasePath: string): DatabaseSync | null {
  const database = new DatabaseSync(databasePath, {
    allowExtension: false,
    enableDoubleQuotedStringLiterals: false,
    enableForeignKeyConstraints: true,
  })
  try {
    database.exec("PRAGMA trusted_schema = OFF")
    database.exec("PRAGMA journal_mode = DELETE")
    database.exec("PRAGMA synchronous = FULL")
    database.exec("PRAGMA foreign_keys = ON")
    const rows = database.prepare("PRAGMA quick_check").all()
    const verdicts = rows.map((row) => PragmaTextSchema.parse(renameFirstColumn(row)).value)
    if (verdicts.length !== 1 || verdicts[0] !== "ok") {
      database.close()
      return null
    }
    return database
  } catch (error) {
    database.close()
    if (isCorruptDatabaseError(error)) return null
    throw error
  }
}

function buildLedger(database: DatabaseSync, context: OpenContext): LedgerOpenResult {
  const outcome = prepareProvenanceSchema(database)
  if (outcome.kind !== "ready") {
    database.close()
    return {
      kind: "recovery_required",
      quarantinedPaths: context.quarantinedPaths,
      reason: outcome.kind,
    }
  }
  markPendingRunsInterrupted(database, context.now)
  const store = createProvenanceStore(database, context.now)
  const adoptions = createAdoptionCommands(database, context.now)
  const ledger: ProvenanceLedger = {
    ...store,
    ...adoptions,
    close: () => database.close(),
    createVerifiedBackup: () =>
      createVerifiedBackup(database, { databasePath: context.databasePath, now: context.now }),
    runtimeFacts: () => readRuntimeFacts(database, context.databasePath),
    schemaColumns: () => readSchemaColumns(database),
  }
  return {
    kind: "ready",
    ledger,
    quarantinedPaths: context.quarantinedPaths,
    restoredFromBackup: context.restoredGeneration !== null,
    restoredGeneration: context.restoredGeneration,
    schemaVersion: provenanceSchemaVersion,
  }
}

function readRuntimeFacts(database: DatabaseSync, databasePath: string): LedgerRuntimeFacts {
  const synchronous = readPragmaNumber(database, "synchronous")
  return {
    databasePath,
    foreignKeys: readPragmaNumber(database, "foreign_keys") === 1,
    journalMode: readPragmaText(database, "journal_mode"),
    schemaVersion: readSchemaVersion(database),
    sqliteVersion: PragmaTextSchema.parse(
      database.prepare("SELECT sqlite_version() AS value").get(),
    ).value,
    synchronous: synchronousLabels[synchronous] ?? "unknown",
    trustedSchema: readPragmaNumber(database, "trusted_schema") === 1,
  }
}

function readPragmaNumber(database: DatabaseSync, pragma: string): number {
  const row = database.prepare(`PRAGMA ${pragma}`).get()
  return PragmaNumberSchema.parse(renameFirstColumn(row)).value
}

function readPragmaText(database: DatabaseSync, pragma: string): string {
  const row = database.prepare(`PRAGMA ${pragma}`).get()
  return PragmaTextSchema.parse(renameFirstColumn(row)).value
}

function renameFirstColumn(row: unknown): { readonly value: unknown } {
  const entries = Object.entries(z.record(z.string(), z.unknown()).parse(row))
  return { value: entries[0]?.[1] }
}
