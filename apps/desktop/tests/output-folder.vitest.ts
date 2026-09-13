// @vitest-environment node

import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, test } from "vitest"
import { openOutputFolder } from "../electron/output-folder.ts"

let root: string | undefined

afterEach(async () => {
  if (root !== undefined) {
    await rm(root, { force: true, recursive: true })
    root = undefined
  }
})

function recordOpens(errorMessage = "") {
  const opened: string[] = []
  return {
    opened,
    openPath: async (targetPath: string) => {
      opened.push(targetPath)
      return errorMessage
    },
  }
}

describe("openOutputFolder", () => {
  test("opens_the_real_output_directory_for_a_single_species_result", async () => {
    root = await mkdtemp(join(tmpdir(), "kindmeat-open-"))
    const outputPath = join(root, "이력번호(라벨지)_26.09.13")
    await mkdir(join(outputPath, "돼지고기"), { recursive: true })
    const shell = recordOpens()

    const result = await openOutputFolder(outputPath, shell)

    expect(result).toEqual({ kind: "opened", path: await realpath(outputPath) })
    expect(shell.opened).toEqual([await realpath(outputPath)])
  })

  test("reports_missing_moved_or_unsafe_folders_without_opening_anything", async () => {
    root = await mkdtemp(join(tmpdir(), "kindmeat-open-"))
    const outside = await mkdtemp(join(tmpdir(), "kindmeat-open-outside-"))
    const shell = recordOpens()
    try {
      const missing = await openOutputFolder(join(root, "gone"), shell)
      expect(missing.kind).toBe("unavailable")
      if (missing.kind === "unavailable") expect(missing.message).toContain("찾을 수 없습니다")

      await writeFile(join(root, "file.lafx"), "x")
      expect((await openOutputFolder(join(root, "file.lafx"), shell)).kind).toBe("unavailable")

      await symlink(outside, join(root, "linked"))
      expect((await openOutputFolder(join(root, "linked"), shell)).kind).toBe("unavailable")
      expect((await openOutputFolder("   ", shell)).kind).toBe("unavailable")
      expect(shell.opened).toEqual([])
    } finally {
      await rm(outside, { force: true, recursive: true })
    }
  })

  test("surfaces_a_shell_failure_as_a_visible_korean_error", async () => {
    root = await mkdtemp(join(tmpdir(), "kindmeat-open-"))
    const shell = recordOpens("Failed to open path")

    const result = await openOutputFolder(root, shell)

    expect(result.kind).toBe("unavailable")
    if (result.kind === "unavailable") expect(result.message).toContain("열지 못했습니다")
    expect(shell.opened).toHaveLength(1)
  })
})
