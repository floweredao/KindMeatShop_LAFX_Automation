import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, expect, test } from "vitest"

type SplitLabelFolderInvocation =
  import("../electron/split-label-folders.ts").SplitLabelFolderInvocation

const {
  beefLabelFolderName,
  leftSplitFolderEnvironmentVariable,
  openSplitLabelFolders,
  porkLabelFolderName,
  powerShellTimeoutMilliseconds,
  resolveWindowsPowerShellExecutable,
  rightSplitFolderEnvironmentVariable,
  splitLabelFolderScript,
} = await import("../electron/split-label-folders.ts")
const unavailableMessage =
  "수정한 소고기와 돼지고기 폴더를 좌우로 열 수 없습니다. 검증 결과에 두 폴더가 있는지 확인하세요."

async function createLabelFolder(childNames: readonly string[]): Promise<string> {
  const labelFolder = await mkdtemp(path.join(tmpdir(), "kindmeat-split-"))
  for (const childName of childNames) {
    await mkdir(path.join(labelFolder, childName))
  }
  return labelFolder
}

function recordPowerShell(succeeds: boolean) {
  const invocations: SplitLabelFolderInvocation[] = []
  return {
    invocations,
    runPowerShell: (invocation: SplitLabelFolderInvocation) => {
      invocations.push(invocation)
      return Promise.resolve(succeeds)
    },
  }
}

describe("split label folder launcher", () => {
  test("PowerShell uses the pinned System32 executable and a bounded timeout", () => {
    expect(resolveWindowsPowerShellExecutable("D:\\Windows")).toBe(
      "D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    )
    expect(powerShellTimeoutMilliseconds).toBe(30_000)
  })

  test("non-Windows platforms report the Korean message without spawning PowerShell", async () => {
    const labelFolder = await createLabelFolder([beefLabelFolderName, porkLabelFolderName])
    const powerShell = recordPowerShell(true)
    try {
      await expect(
        openSplitLabelFolders(labelFolder, {
          platform: "darwin",
          runPowerShell: powerShell.runPowerShell,
        }),
      ).resolves.toEqual({ kind: "unavailable", message: unavailableMessage })
      expect(powerShell.invocations).toEqual([])
    } finally {
      await rm(labelFolder, { force: true, recursive: true })
    }
  })

  test("a missing or unconfigured child folder never reaches PowerShell", async () => {
    const labelFolder = await createLabelFolder([beefLabelFolderName])
    const powerShell = recordPowerShell(true)
    try {
      await expect(
        openSplitLabelFolders(labelFolder, {
          platform: "win32",
          runPowerShell: powerShell.runPowerShell,
        }),
      ).resolves.toEqual({ kind: "unavailable", message: unavailableMessage })
      await expect(
        openSplitLabelFolders("   ", {
          platform: "win32",
          runPowerShell: powerShell.runPowerShell,
        }),
      ).resolves.toEqual({ kind: "unavailable", message: unavailableMessage })
      expect(powerShell.invocations).toEqual([])
    } finally {
      await rm(labelFolder, { force: true, recursive: true })
    }
  })

  test("a symlinked child folder is rejected instead of traversed", async () => {
    const labelFolder = await createLabelFolder([beefLabelFolderName])
    const outsideFolder = await mkdtemp(path.join(tmpdir(), "kindmeat-split-outside-"))
    const powerShell = recordPowerShell(true)
    try {
      await symlink(outsideFolder, path.join(labelFolder, porkLabelFolderName))

      await expect(
        openSplitLabelFolders(labelFolder, {
          platform: "win32",
          runPowerShell: powerShell.runPowerShell,
        }),
      ).resolves.toEqual({ kind: "unavailable", message: unavailableMessage })
      expect(powerShell.invocations).toEqual([])
    } finally {
      await rm(labelFolder, { force: true, recursive: true })
      await rm(outsideFolder, { force: true, recursive: true })
    }
  })

  test("Windows runs the static script and passes folder paths only through the environment", async () => {
    const labelFolder = await createLabelFolder([beefLabelFolderName, porkLabelFolderName])
    const powerShell = recordPowerShell(true)
    try {
      await expect(
        openSplitLabelFolders(labelFolder, {
          platform: "win32",
          runPowerShell: powerShell.runPowerShell,
        }),
      ).resolves.toEqual({ kind: "opened" })

      const invocation = powerShell.invocations[0]
      expect(powerShell.invocations).toHaveLength(1)
      expect(invocation?.script).toBe(splitLabelFolderScript)
      expect(invocation?.script).not.toContain(labelFolder)
      expect(invocation?.script).not.toContain(beefLabelFolderName)
      expect(invocation?.script).not.toContain(porkLabelFolderName)
      expect(invocation?.script).toContain(`$env:${leftSplitFolderEnvironmentVariable}`)
      expect(invocation?.script).toContain(`$env:${rightSplitFolderEnvironmentVariable}`)
      expect(invocation?.env).toEqual({
        [leftSplitFolderEnvironmentVariable]: await realpath(
          path.join(labelFolder, beefLabelFolderName),
        ),
        [rightSplitFolderEnvironmentVariable]: await realpath(
          path.join(labelFolder, porkLabelFolderName),
        ),
      })
    } finally {
      await rm(labelFolder, { force: true, recursive: true })
    }
  })

  test("a failing or throwing PowerShell run reports the Korean message", async () => {
    const labelFolder = await createLabelFolder([beefLabelFolderName, porkLabelFolderName])
    try {
      await expect(
        openSplitLabelFolders(labelFolder, {
          platform: "win32",
          runPowerShell: recordPowerShell(false).runPowerShell,
        }),
      ).resolves.toEqual({ kind: "unavailable", message: unavailableMessage })
      await expect(
        openSplitLabelFolders(labelFolder, {
          platform: "win32",
          runPowerShell: () => Promise.reject(new Error("powershell.exe is missing")),
        }),
      ).resolves.toEqual({ kind: "unavailable", message: unavailableMessage })
    } finally {
      await rm(labelFolder, { force: true, recursive: true })
    }
  })
})
