import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { _electron as electron } from "@playwright/test"

const evidenceDirectory = process.argv[2]
if (evidenceDirectory === undefined) {
  throw new Error("Usage: smoke-electron.mjs <evidence-directory>")
}

await mkdir(evidenceDirectory, { recursive: true })
const userDataDirectory = await mkdtemp(path.join(tmpdir(), "kindmeat-electron-"))
let desktopApp

try {
  desktopApp = await electron.launch({
    args: [".", `--user-data-dir=${userDataDirectory}`],
    cwd: process.cwd(),
    env: {
      ...process.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
    },
  })
  const window = await desktopApp.firstWindow()
  await window.getByRole("heading", { level: 1, name: "전체 라벨 수정" }).waitFor()
  const snapshot = await window.evaluate(() => window.kindMeatDesktop?.getSnapshot())
  const runtime = await window.evaluate(() => ({
    desktopBridge: typeof window.kindMeatDesktop,
    nodeRequire: typeof globalThis.require,
    title: document.title,
  }))

  await window.screenshot({
    path: `${evidenceDirectory}/electron-validation.png`,
    timeout: 60_000,
  })
  await window.getByRole("button", { name: "설정" }).click()
  await window.getByRole("heading", { level: 1, name: "설정" }).waitFor()
  await window.screenshot({
    path: `${evidenceDirectory}/electron-settings.png`,
    timeout: 60_000,
  })

  await writeFile(
    `${evidenceDirectory}/runtime.json`,
    `${JSON.stringify({ runtime, snapshot }, null, 2)}\n`,
    "utf8",
  )
} finally {
  await desktopApp?.close()
  await rm(userDataDirectory, { force: true, recursive: true })
}
