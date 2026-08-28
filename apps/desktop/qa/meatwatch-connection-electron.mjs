import { execFile } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { _electron as electron } from "@playwright/test"

const executeFile = promisify(execFile)
const evidenceDirectory =
  process.argv[2] ??
  process.env.KINDMEAT_QA_EVIDENCE_DIRECTORY ??
  ".omo/evidence/kindmeat/meatwatch-official-rest/electron"

async function runCase({ name, settingsExpectedText, systemId, validationExpectedText }) {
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
    await window.getByRole("heading", { level: 1, name: "전체 라벨 수정" }).waitFor()
    await window.getByText(validationExpectedText).waitFor()
    const settingsNavigation = window.getByRole("button", { name: "설정" })
    await settingsNavigation.evaluate((element) => {
      delete document.documentElement.dataset.qaNavSettled
      const finish = () => {
        element.removeEventListener("transitionend", onTransitionEnd)
        document.documentElement.dataset.qaNavSettled = "true"
      }
      const onTransitionEnd = (event) => {
        if (event.propertyName === "background-color") {
          finish()
        }
      }
      element.addEventListener("transitionend", onTransitionEnd)
      window.requestAnimationFrame(() => {
        const durations = getComputedStyle(element)
          .transitionDuration.split(",")
          .map((duration) => Number.parseFloat(duration))
        if (durations.every((duration) => duration === 0)) {
          finish()
        }
      })
    })
    await settingsNavigation.click()
    await window.locator('html[data-qa-nav-settled="true"]').waitFor({ timeout: 1_000 })
    await window.getByRole("heading", { level: 1, name: "설정" }).waitFor()
    await window.getByText(settingsExpectedText).waitFor()
    await window.screenshot({
      path: path.join(evidenceDirectory, `${name}.png`),
      timeout: 60_000,
    })
    const connectionMode = await window.locator(".connection-banner").getAttribute("data-mode")
    const snapshot = await window.evaluate(() => window.kindMeatDesktop?.getSnapshot())
    const runtime = await window.evaluate(() => ({
      desktopBridge: typeof window.kindMeatDesktop,
      nodeRequire: typeof globalThis.require,
    }))
    return {
      connectionMode,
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
  name: "official-connected",
  settingsExpectedText: /MeatWatch API가 연결되었습니다/u,
  systemId: "test2000",
  validationExpectedText: /필요한 API를 실행 시 다시 확인/u,
})
const rejected = await runCase({
  name: "rejected-system-id",
  settingsExpectedText: /MeatWatch API 사용 승인을 기다리고/u,
  systemId: "invalid0000",
  validationExpectedText: /필요한 API를 실행 시 다시 확인/u,
})
if (connected.connectionMode !== "connected") {
  throw new Error("Official MeatWatch Electron connection did not become connected")
}
if (rejected.connectionMode !== "approval_pending") {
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
