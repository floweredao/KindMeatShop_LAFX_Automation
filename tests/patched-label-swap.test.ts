import { describe, expect, test } from "bun:test"
import {
  archivePreviousPatchedLabelDirectory,
  swapPatchedLabelDirectory,
} from "../src/patched-label-swap.ts"

describe("swapPatchedLabelDirectory", () => {
  test("rolls_back_from_the_recovery_path_when_publish_rename_fails", async () => {
    // Given
    const calls: [string, string][] = []
    const renameEntry = async (source: string, destination: string) => {
      calls.push([source, destination])
      if (source === "temporary") {
        throw new Error("publish failed")
      }
    }

    // When
    const result = await swapPatchedLabelDirectory(
      {
        currentExists: true,
        currentPath: "current",
        recoveryPath: "recovery",
        temporaryPath: "temporary",
      },
      renameEntry,
    )

    // Then
    expect(result).toEqual({ ok: false, error: { kind: "output_failed" } })
    expect(calls).toEqual([
      ["current", "recovery"],
      ["temporary", "current"],
      ["recovery", "current"],
    ])
  })

  test("reports_the_recoverable_path_when_rollback_itself_fails", async () => {
    // Given
    const renameEntry = async (source: string) => {
      if (source === "temporary" || source === "recovery") {
        throw new Error("rename failed")
      }
    }

    // When
    const result = await swapPatchedLabelDirectory(
      {
        currentExists: true,
        currentPath: "current",
        recoveryPath: "recovery",
        temporaryPath: "temporary",
      },
      renameEntry,
    )

    // Then
    expect(result).toEqual({
      ok: false,
      error: { kind: "rollback_failed", recoveryPath: "recovery" },
    })
  })
})

describe("archivePreviousPatchedLabelDirectory", () => {
  test("restores_the_previous_output_when_archiving_fails", async () => {
    const calls: string[] = []
    const result = await archivePreviousPatchedLabelDirectory(
      {
        archiveRoot: "archive",
        archivedPath: "archived",
        currentPath: "current",
        recoveryPath: "recovery",
        temporaryPath: "temporary",
      },
      {
        makeDirectory: async () => {
          calls.push("mkdir archive")
        },
        removeEntry: async (path) => {
          calls.push(`remove ${path}`)
        },
        renameEntry: async (source, destination) => {
          calls.push(`rename ${source} ${destination}`)
          if (source === "recovery" && destination === "archived") {
            throw new Error("archive failed")
          }
        },
      },
    )

    expect(result).toEqual({
      ok: false,
      error: { kind: "recovery_failed", recoveryPath: "recovery" },
    })
    expect(calls).toEqual([
      "mkdir archive",
      "rename recovery archived",
      "rename current temporary",
      "rename recovery current",
      "remove temporary",
    ])
  })

  test("reports_the_recovery_path_when_archive_rollback_fails", async () => {
    const result = await archivePreviousPatchedLabelDirectory(
      {
        archiveRoot: "archive",
        archivedPath: "archived",
        currentPath: "current",
        recoveryPath: "recovery",
        temporaryPath: "temporary",
      },
      {
        makeDirectory: async () => undefined,
        removeEntry: async () => undefined,
        renameEntry: async (source, destination) => {
          if (
            (source === "recovery" && destination === "archived") ||
            (source === "recovery" && destination === "current")
          ) {
            throw new Error("rename failed")
          }
        },
      },
    )

    expect(result).toEqual({
      ok: false,
      error: { kind: "rollback_failed", recoveryPath: "recovery" },
    })
  })
})
