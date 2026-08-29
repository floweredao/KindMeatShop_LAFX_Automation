import { stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { _electron as electron } from "@playwright/test"

const [executableArgument, userDataArgument, evidenceArgument] = process.argv.slice(2)
if (
  executableArgument === undefined ||
  userDataArgument === undefined ||
  evidenceArgument === undefined
) {
  throw new Error(
    "Usage: packaged-sqlite-launch.mjs <executable> <user-data-directory> <evidence-directory>",
  )
}

const executablePath = path.resolve(executableArgument)
const userDataDirectory = path.resolve(userDataArgument)
const evidenceDirectory = path.resolve(evidenceArgument)
const databasePath = path.join(userDataDirectory, "label-provenance.sqlite3")

function check(condition, message) {
  if (!condition) throw new Error(message)
}

async function launchAndObserve(sequence) {
  const desktopApp = await electron.launch({
    args: [`--user-data-dir=${userDataDirectory}`],
    executablePath,
  })
  try {
    const window = await desktopApp.firstWindow()
    await window.getByRole("heading", { level: 1, name: "전체 라벨 수정" }).waitFor()
    const runtime = await desktopApp.evaluate(({ app }) => ({
      isPackaged: app.isPackaged,
      userData: app.getPath("userData"),
      versions: {
        electron: process.versions.electron,
        node: process.versions.node,
        sqlite: process.versions.sqlite,
      },
    }))
    check(runtime.isPackaged, `launch ${sequence} did not run a packaged application`)
    check(
      path.resolve(runtime.userData).toLowerCase() === userDataDirectory.toLowerCase(),
      `launch ${sequence} used unexpected userData: ${runtime.userData}`,
    )
    const database = await stat(databasePath)
    check(database.isFile() && database.size > 0, `launch ${sequence} did not open the ledger`)
    return { databaseSize: database.size, runtime, sequence, windowReady: true }
  } finally {
    await desktopApp.close()
  }
}

const launches = [await launchAndObserve(1), await launchAndObserve(2)]
await writeFile(
  path.join(evidenceDirectory, "packaged-launch.json"),
  `${JSON.stringify({ databasePath, launches, status: "PASS" }, null, 2)}\n`,
  "utf8",
)
console.log(`packaged launches: PASS (${launches.length})`)
