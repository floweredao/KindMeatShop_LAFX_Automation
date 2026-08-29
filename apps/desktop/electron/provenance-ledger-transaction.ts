import type { DatabaseSync } from "node:sqlite"

export function inLedgerTransaction(database: DatabaseSync, operation: () => void): void {
  database.exec("BEGIN IMMEDIATE")
  try {
    operation()
    database.exec("COMMIT")
  } catch (error) {
    database.exec("ROLLBACK")
    throw error
  }
}
