import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { _electron as electron } from "@playwright/test"

const executeFile = promisify(execFile)
const evidenceDirectory =
  process.argv[2] ?? ".omo/evidence/kindmeat/meatwatch-official-rest/electron"

async function runCase({ expectedText, name, systemId }) {
  const userDataDirectory = await mkdtemp(path.join(tmpdir(), `kindmeat-meatwatch-${name}-`))
  let desktopApp
  try {
    await writeFile(
      path.join(userDataDirectory, "settings.json"),
      `${JSON.stringify(
        {
          inventoryWorkbook: "",
          labelFolder: "",
          meatWatchSystemId: systemId,
          outputDirectory: "",
        },
        null,
        2,
      )}\n`,
      "utf8",
    )
    desktopApp = await electron.launch({
      args: [".", `--user-data-dir=${userDataDirectory}`],
      cwd: process.cwd(),
      env: {
        ...process.env,
        ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
      },
    })
    const window = await desktopApp.firstWindow()
    await window.getByRole("heading", { level: 1, name: "라벨 검증" }).waitFor()
    await window.getByText(expectedText).waitFor()
    await window.getByRole("button", { name: "설정" }).click()
    await window.getByRole("heading", { level: 1, name: "설정" }).waitFor()
    await window.getByText(expectedText).waitFor()
    await window.screenshot({
      path: path.join(evidenceDirectory, `${name}.png`),
      timeout: 60_000,
    })
    const snapshot = await window.evaluate(() => window.kindMeatDesktop?.getSnapshot())
    const runtime = await window.evaluate(() => ({
      desktopBridge: typeof window.kindMeatDesktop,
      nodeRequire: typeof globalThis.require,
    }))
    return {
      connection: snapshot?.connection,
      runtime,
      systemIdConfigured: snapshot?.settings.meatWatchSystemId.length !== 0,
    }
  } finally {
    await desktopApp?.close()
    await rm(userDataDirectory, { force: true, recursive: true })
  }
}

await mkdir(evidenceDirectory, { recursive: true })
const [commitResult, worktreeResult] = await Promise.all([
  executeFile("git", ["rev-parse", "HEAD"], { cwd: process.cwd() }),
  executeFile("git", ["status", "--short"], { cwd: process.cwd() }),
])
const connected = await runCase({
  expectedText: /MeatWatch API가 연결되었습니다/u,
  name: "official-connected",
  systemId: "test2000",
})
const rejected = await runCase({
  expectedText: /MeatWatch API 사용 승인을 기다리고/u,
  name: "rejected-system-id",
  systemId: "invalid0000",
})
if (connected.connection?.kind !== "connected") {
  throw new Error("Official MeatWatch Electron connection did not become connected")
}
if (rejected.connection?.kind !== "blocked" || rejected.connection.reason !== "approval_pending") {
  throw new Error("Rejected MeatWatch system ID did not fail closed")
}
if (connected.runtime.desktopBridge !== "object" || connected.runtime.nodeRequire !== "undefined") {
  throw new Error("Electron renderer isolation changed during the MeatWatch QA")
}

await writeFile(
  path.join(evidenceDirectory, "report.json"),
  `${JSON.stringify(
    {
      connected,
      provenance: {
        commitSha: commitResult.stdout.trim(),
        worktreeStatus: worktreeResult.stdout.trim(),
      },
      rejected,
    },
    null,
    2,
  )}\n`,
  "utf8",
)
