import type { DatabaseSync } from "node:sqlite"
import { z } from "zod"
import { provenanceSchemaVersion } from "./provenance-ledger-contracts.ts"

const initialSchemaStatements = [
  `CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    original_root TEXT NOT NULL,
    original_root_identity TEXT NOT NULL,
    current_root TEXT NOT NULL,
    current_root_identity TEXT NOT NULL,
    output_root TEXT NOT NULL,
    output_root_identity TEXT,
    active_baseline_run_id TEXT REFERENCES runs(id) DEFERRABLE INITIALLY DEFERRED,
    created_at TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    parent_run_id TEXT REFERENCES runs(id),
    status TEXT NOT NULL CHECK (status IN ('pending', 'committed', 'failed', 'interrupted')),
    started_at TEXT NOT NULL,
    settled_at TEXT,
    CHECK ((status = 'pending') = (settled_at IS NULL))
  ) STRICT`,
  "CREATE INDEX runs_by_workspace_status ON runs (workspace_id, status)",
  `CREATE TABLE observations (
    id INTEGER PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs(id),
    label_key TEXT NOT NULL,
    role TEXT NOT NULL
      CHECK (role IN ('original', 'field_current', 'output_planned', 'output_actual')),
    relative_path TEXT NOT NULL,
    content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64),
    byte_length INTEGER NOT NULL CHECK (byte_length >= 0),
    structural_fingerprint TEXT,
    product_mapping_key TEXT,
    history_number TEXT,
    observed_at TEXT NOT NULL,
    UNIQUE (run_id, label_key, role)
  ) STRICT`,
  `CREATE TABLE history_adoptions (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    label_key TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    structural_fingerprint TEXT NOT NULL,
    field_sha256 TEXT NOT NULL CHECK (length(field_sha256) = 64),
    adopted_history_number TEXT NOT NULL,
    product_mapping_key TEXT NOT NULL,
    resolved_xlsx_history_number TEXT,
    provider TEXT NOT NULL CHECK (provider IN ('meatwatch_import', 'mtrace_domestic')),
    provider_verified_at TEXT NOT NULL,
    slaughter_date TEXT NOT NULL,
    slaughter_end_date TEXT,
    policy_version INTEGER NOT NULL CHECK (policy_version >= 1),
    source TEXT NOT NULL CHECK (source IN ('app_recorded', 'accepted_external')),
    status TEXT NOT NULL CHECK (
      status IN (
        'active', 'absorbed', 'superseded', 'revoked', 'expired', 'review_required', 'invalidated'
      )
    ),
    accepted_run_id TEXT REFERENCES runs(id),
    supersedes_id TEXT REFERENCES history_adoptions(id),
    superseded_by_id TEXT REFERENCES history_adoptions(id) DEFERRABLE INITIALLY DEFERRED,
    adopted_at TEXT NOT NULL,
    CHECK ((status = 'superseded') = (superseded_by_id IS NOT NULL))
  ) STRICT`,
  `CREATE UNIQUE INDEX history_adoptions_single_active_label
    ON history_adoptions (workspace_id, label_key) WHERE status = 'active'`,
  `CREATE TABLE publication_journal (
    id INTEGER PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs(id),
    phase TEXT NOT NULL CHECK (phase IN ('prepared', 'published', 'archived', 'rolled_back')),
    phase_rank INTEGER NOT NULL CHECK (phase_rank BETWEEN 1 AND 4),
    detail TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    UNIQUE (run_id, phase)
  ) STRICT`,
] as const

const provenanceMigrations = [
  { statements: initialSchemaStatements, version: 1 },
  {
    statements: [
      `CREATE TABLE previous_backup_recovery (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
        candidate_root TEXT,
        candidate_root_identity TEXT,
        restored_at TEXT NOT NULL,
        CHECK ((candidate_root IS NULL) = (candidate_root_identity IS NULL))
      ) STRICT`,
    ],
    version: 2,
  },
  {
    statements: [
      `CREATE TABLE workspace_label_resets (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        label_key TEXT NOT NULL,
        run_id TEXT NOT NULL REFERENCES runs(id),
        PRIMARY KEY (workspace_id, label_key, run_id)
      ) STRICT`,
    ],
    version: 3,
  },
  {
    statements: [
      `CREATE TABLE managed_label_roots (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
        active_root TEXT NOT NULL UNIQUE
      ) STRICT`,
      `CREATE TABLE managed_label_authority (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        label_key TEXT NOT NULL,
        run_id TEXT NOT NULL REFERENCES runs(id),
        latest_json TEXT NOT NULL,
        PRIMARY KEY (workspace_id, label_key)
      ) STRICT`,
      `CREATE TABLE managed_label_operations (
        operation_id TEXT PRIMARY KEY REFERENCES runs(id),
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        receipt_json TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved INTEGER NOT NULL CHECK (resolved IN (0, 1)),
        retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1))
      ) STRICT`,
    ],
    version: 4,
  },
  {
    statements: [
      `CREATE TABLE managed_template_versions (
        run_id TEXT PRIMARY KEY REFERENCES runs(id),
        workspace_id TEXT NOT NULL REFERENCES workspaces(id),
        original_root TEXT NOT NULL,
        original_root_identity TEXT NOT NULL,
        previous_original_root TEXT NOT NULL,
        previous_original_root_identity TEXT NOT NULL,
        registered_json TEXT NOT NULL,
        previous_authority_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        undone_run_id TEXT REFERENCES runs(id)
      ) STRICT`,
    ],
    version: 5,
  },
] as const

const requiredTables = [
  "managed_label_roots",
  "managed_label_authority",
  "managed_label_operations",
  "managed_template_versions",
  "history_adoptions",
  "observations",
  "previous_backup_recovery",
  "publication_journal",
  "runs",
  "workspace_label_resets",
  "workspaces",
] as const

const UserVersionSchema = z.object({ user_version: z.number().int().nonnegative() })
const NameSchema = z.object({ name: z.string() })
const ColumnSchema = z.object({ column_name: z.string(), table_name: z.string() })

export type MigrationOutcome =
  | { readonly kind: "ready" }
  | { readonly kind: "migration_failed" }
  | { readonly kind: "schema_malformed" }
  | { readonly kind: "schema_newer_than_supported" }

export function readSchemaVersion(database: DatabaseSync): number {
  return UserVersionSchema.parse(database.prepare("PRAGMA user_version").get()).user_version
}

export function readSchemaColumns(database: DatabaseSync): readonly string[] {
  const rows = database
    .prepare(
      `SELECT tables.name AS table_name, columns.name AS column_name
       FROM sqlite_schema AS tables
       JOIN pragma_table_info(tables.name) AS columns
       WHERE tables.type = 'table' AND tables.name NOT LIKE 'sqlite_%'
       ORDER BY table_name, column_name`,
    )
    .all()
  return rows.map((row) => {
    const column = ColumnSchema.parse(row)
    return `${column.table_name}.${column.column_name}`
  })
}

export function prepareProvenanceSchema(database: DatabaseSync): MigrationOutcome {
  const version = readSchemaVersion(database)
  if (version > provenanceSchemaVersion) return { kind: "schema_newer_than_supported" }
  if (version < provenanceSchemaVersion && !applyMigrations(database, version)) {
    return { kind: "migration_failed" }
  }
  return hasRequiredTables(database) ? { kind: "ready" } : { kind: "schema_malformed" }
}

function applyMigrations(database: DatabaseSync, currentVersion: number): boolean {
  try {
    database.exec("BEGIN IMMEDIATE")
    for (const migration of provenanceMigrations) {
      if (migration.version <= currentVersion) continue
      for (const statement of migration.statements) database.exec(statement)
      database.exec(`PRAGMA user_version = ${migration.version}`)
    }
    database.exec("COMMIT")
    return true
  } catch (error) {
    if (!(error instanceof Error)) throw error
    database.exec("ROLLBACK")
    return false
  }
}

function hasRequiredTables(database: DatabaseSync): boolean {
  const statement = database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
  const present = new Set(statement.all().map((row) => NameSchema.parse(row).name))
  return requiredTables.every((table) => present.has(table))
}
