import { randomUUID } from "node:crypto"
import { access, copyFile, open, rename, rm } from "node:fs/promises"
import path from "node:path"
import { backup, DatabaseSync } from "node:sqlite"
import { z } from "zod"
import {
  type LedgerBackupGeneration,
  type LedgerBackupReport,
  LedgerError,
  provenanceSchemaVersion,
} from "./provenance-ledger-contracts.ts"
import { prepareProvenanceSchema, readSchemaVersion } from "./provenance-ledger-schema.ts"

const IntegritySchema = z.object({ integrity_check: z.string() })
const corruptSqliteCodes = new Set([11, 26])

export function provenanceBackupPath(databasePath: string): string {
  return `${databasePath}.backup`
}

export function provenancePreviousBackupPath(databasePath: string): string {
  return `${databasePath}.backup-previous`
}

export function isCorruptDatabaseError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "errcode" in error &&
    typeof error.errcode === "number" &&
    corruptSqliteCodes.has(error.errcode)
  )
}

export async function createVerifiedBackup(
  database: DatabaseSync,
  context: { readonly databasePath: string; readonly now: () => string },
): Promise<LedgerBackupReport> {
  const stagingPath = `${context.databasePath}.backup-staging-${randomUUID()}`
  const currentPath = provenanceBackupPath(context.databasePath)
  const previousPath = provenancePreviousBackupPath(context.databasePath)
  try {
    const pageCount = await backup(database, stagingPath)
    if (!(await isVerifiedBackupFile(stagingPath))) {
      throw new LedgerError("Provenance ledger backup failed its integrity check")
    }
    const rotated = await exists(currentPath)
    if (rotated) {
      await rm(previousPath, { force: true })
      await rename(currentPath, previousPath)
    }
    await rename(stagingPath, currentPath)
    await syncDirectory(path.dirname(context.databasePath))
    return {
      backupPath: currentPath,
      integrity: "ok",
      pageCount,
      previousPath: rotated ? previousPath : null,
      schemaVersion: provenanceSchemaVersion,
      verifiedAt: context.now(),
    }
  } catch (error) {
    await rm(stagingPath, { force: true })
    throw error
  }
}

export async function quarantineCorruptDatabase(
  databasePath: string,
  now: () => string,
): Promise<readonly string[]> {
  const stamp = `${now().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`
  const quarantined: string[] = []
  for (const source of [databasePath, `${databasePath}-journal`]) {
    if (!(await exists(source))) continue
    const destination = `${source}.corrupt-${stamp}`
    await rename(source, destination)
    quarantined.push(destination)
  }
  if (quarantined.length > 0) {
    await syncDirectory(path.dirname(databasePath))
  }
  return quarantined
}

export async function restoreFromVerifiedBackup(
  databasePath: string,
  now: () => string,
): Promise<LedgerBackupGeneration | null> {
  const candidates = [
    { generation: "current", path: provenanceBackupPath(databasePath) },
    { generation: "previous", path: provenancePreviousBackupPath(databasePath) },
  ] as const
  for (const candidate of candidates) {
    if (!(await isVerifiedBackupFile(candidate.path))) continue
    const stagingPath = `${databasePath}.restore-staging-${randomUUID()}`
    try {
      await copyFile(candidate.path, stagingPath)
      if (!prepareRestoredBackup(stagingPath, candidate.generation, now)) {
        await rm(stagingPath, { force: true })
        continue
      }
      const staging = await open(stagingPath, "r+")
      try {
        await staging.sync()
      } finally {
        await staging.close()
      }
      await rename(stagingPath, databasePath)
      await syncDirectory(path.dirname(databasePath))
    } catch (error) {
      await rm(stagingPath, { force: true })
      throw error
    }
    return candidate.generation
  }
  return null
}

function prepareRestoredBackup(
  databasePath: string,
  generation: LedgerBackupGeneration,
  now: () => string,
): boolean {
  const database = new DatabaseSync(databasePath)
  try {
    const migrated = prepareProvenanceSchema(database)
    if (migrated.kind !== "ready") return false
    database.exec("BEGIN IMMEDIATE")
    database.exec("DELETE FROM previous_backup_recovery")
    if (generation === "previous") {
      database
        .prepare(
          `INSERT INTO previous_backup_recovery (
             workspace_id, candidate_root, candidate_root_identity, restored_at
           )
           SELECT id, NULL, NULL, ? FROM workspaces`,
        )
        .run(now())
    }
    database.exec("COMMIT")
    return true
  } catch (error) {
    if (!(error instanceof Error)) throw error
    if (database.isTransaction) database.exec("ROLLBACK")
    return false
  } finally {
    database.close()
  }
}

async function isVerifiedBackupFile(candidatePath: string): Promise<boolean> {
  if (!(await exists(candidatePath))) return false
  let database: DatabaseSync | undefined
  try {
    database = new DatabaseSync(candidatePath, { readOnly: true })
    const rows = database.prepare("PRAGMA integrity_check").all()
    const verdicts = rows.map((row) => IntegritySchema.parse(row).integrity_check)
    const version = readSchemaVersion(database)
    return (
      verdicts.length === 1 &&
      verdicts[0] === "ok" &&
      version >= 1 &&
      version <= provenanceSchemaVersion
    )
  } catch (error) {
    if (isCorruptDatabaseError(error)) return false
    throw error
  } finally {
    database?.close()
  }
}

async function syncDirectory(directory: string): Promise<void> {
  try {
    const handle = await open(directory, "r")
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "EINVAL" || error.code === "EISDIR" || error.code === "EPERM")
    ) {
      return
    }
    throw error
  }
}

function exists(filePath: string): Promise<boolean> {
  return access(filePath).then(
    () => true,
    () => false,
  )
}
