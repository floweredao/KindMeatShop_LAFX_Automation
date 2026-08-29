import { watch } from "node:fs"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"

const [mode, databasePath, reportPath] = process.argv.slice(2)
if ((mode !== "seed" && mode !== "verify" && mode !== "watch") || databasePath === undefined) {
  throw new Error("Usage: packaged-ledger-probe.mjs seed|verify|watch <database> [report]")
}

const workspaceId = "packaged-startup-workspace"
const runId = "packaged-startup-pending-run"
const database = new DatabaseSync(databasePath)

function readReport() {
  const run = database.prepare("SELECT status, settled_at FROM runs WHERE id = ?").get(runId)
  const integrity = database.prepare("PRAGMA quick_check").get()
  const schemaVersion = database.prepare("PRAGMA user_version").get()
  const passed =
    run?.status === "interrupted" &&
    typeof run.settled_at === "string" &&
    integrity?.quick_check === "ok" &&
    schemaVersion?.user_version === 2
  return {
    checks: {
      pendingRunInterrupted: run?.status === "interrupted",
      quickCheck: integrity?.quick_check === "ok",
      schemaVersion: schemaVersion?.user_version === 2,
      settledAtRecorded: typeof run?.settled_at === "string",
    },
    databasePath,
    result: passed ? "PASS" : "FAIL",
    runtime: { node: process.versions.node, sqlite: process.versions.sqlite },
  }
}

async function writeVerifiedReport() {
  if (reportPath === undefined) throw new Error(`${mode} mode requires a report path`)
  const report = readReport()
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8")
  if (report.result !== "PASS") {
    throw new Error(`Packaged ledger reopen proof failed: ${JSON.stringify(report)}`)
  }
}

try {
  database.exec("PRAGMA foreign_keys = ON")
  database.exec("PRAGMA busy_timeout = 1000")
  if (mode === "seed") {
    database
      .prepare(
        `INSERT INTO workspaces (
           id, original_root, original_root_identity, current_root, current_root_identity,
           output_root, output_root_identity, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        workspaceId,
        "C:\\packaged-smoke\\original",
        "packaged-original-identity",
        "C:\\packaged-smoke\\original",
        "packaged-original-identity",
        "C:\\packaged-smoke\\output",
        new Date().toISOString(),
      )
    database
      .prepare(
        `INSERT INTO runs (
           id, workspace_id, parent_run_id, status, started_at, settled_at
         ) VALUES (?, ?, NULL, 'pending', ?, NULL)`,
      )
      .run(runId, workspaceId, new Date().toISOString())
    console.log("packaged ledger seed: PASS")
  } else if (mode === "verify") {
    await writeVerifiedReport()
    console.log("packaged ledger reopen: PASS")
  } else {
    await new Promise((resolve, reject) => {
      let lastError = ""
      const watcher = watch(path.dirname(databasePath), (_, fileName) => {
        if (fileName !== null && fileName.toString() !== path.basename(databasePath)) return
        check()
      })
      const timeout = setTimeout(() => {
        watcher.close()
        reject(new Error(`Timed out waiting for packaged ledger reopen${lastError}`))
      }, 15_000)
      const check = () => {
        try {
          if (readReport().result !== "PASS") return
          clearTimeout(timeout)
          watcher.close()
          resolve()
        } catch (error) {
          lastError = `: ${error instanceof Error ? error.message : String(error)}`
        }
      }
      console.log("PACKAGED_LEDGER_WATCH_READY")
      check()
    })
    await writeVerifiedReport()
    console.log("packaged ledger watch: PASS")
  }
} finally {
  database.close()
}
