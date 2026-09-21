import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { z } from "zod"
import type { LabelFile } from "../src/label-inventory.ts"
import {
  type ManagedLabelObserver,
  type ManagedLabelPublicationResult,
  type ManagedLabelReceipt,
  type ManagedLabelStep,
  prepareManagedLabelPublication,
  recoverManagedLabelPublication,
} from "../src/managed-label-publication.ts"
import { makeLafxTestFixture } from "./lafx-test-fixture.ts"

function unwrap<T>(result: ManagedLabelPublicationResult<T>): T {
  if (!result.ok) {
    throw new Error(JSON.stringify(result.error))
  }
  return result.value
}

async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "managed-label-")))
  const activeRoot = join(root, "active")
  const operationDirectory = join(root, "operations")
  await mkdir(join(activeRoot, "nested"), { recursive: true })
  await mkdir(operationDirectory)
  const before = Buffer.from(makeLafxTestFixture("before"))
  const after = Buffer.from(makeLafxTestFixture("after"))
  const names = ["first.lafx", "nested/second.LAFX", "untouched.lafx"]
  const expectedLabels: LabelFile[] = []
  for (const relativePath of names) {
    const absolutePath = join(activeRoot, relativePath)
    await writeFile(absolutePath, before)
    expectedLabels.push({
      absolutePath,
      relativePath,
      fileName: relativePath,
      partName: "fixture",
      processing: null,
      weight: null,
      sha256: createHash("sha256").update(before).digest("hex"),
      size: before.length,
    })
  }
  await writeFile(join(activeRoot, "notes.txt"), "keep me")
  const input = {
    activeRoot,
    operationDirectory,
    operationId: "test-operation",
    expectedLabels,
    replacements: names.slice(0, 2).map((relativePath) => ({ relativePath, bytes: after })),
  }
  return {
    root,
    input,
    before,
    after,
    async dispose() {
      await rm(root, { recursive: true, force: true })
    },
    async assertBefore() {
      for (const path of names) expect(await readFile(join(activeRoot, path))).toEqual(before)
      expect(await readFile(join(activeRoot, "notes.txt"), "utf8")).toBe("keep me")
    },
    async assertAfter() {
      for (const path of names.slice(0, 2)) {
        expect(await readFile(join(activeRoot, path))).toEqual(after)
      }
      expect(await readFile(join(activeRoot, "untouched.lafx"))).toEqual(before)
      expect(await readFile(join(activeRoot, "notes.txt"), "utf8")).toBe("keep me")
    },
    recover(
      receipt: ManagedLabelReceipt,
      decision: "pending" | "committed",
      beforeStep?: ManagedLabelObserver,
    ) {
      return recoverManagedLabelPublication({
        activeRoot,
        operationDirectory,
        receipt,
        decision,
        ...(beforeStep ? { beforeStep } : {}),
      })
    },
  }
}

describe("managed_label_publication", () => {
  test("persists_images_before_apply_and_commits_only_selected_files", async () => {
    // Given
    const f = await fixture()
    try {
      const transaction = unwrap(await prepareManagedLabelPublication(f.input))
      await f.assertBefore()
      // When
      unwrap(await transaction.apply())
      unwrap(await transaction.markCommitted())
      // Then
      await f.assertAfter()
      expect((await readdir(transaction.receipt.operationPath)).length).toBeGreaterThan(2)
      expect((await transaction.rollback()).ok).toBe(false)
      unwrap(await f.recover(transaction.receipt, "committed"))
    } finally {
      await f.dispose()
    }
  })

  test("pending_recovery_rolls_back_after_apply_without_a_commit_marker", async () => {
    // Given
    const f = await fixture()
    try {
      const transaction = unwrap(await prepareManagedLabelPublication(f.input))
      unwrap(await transaction.apply())
      // When
      unwrap(await f.recover(transaction.receipt, "pending"))
      // Then
      await f.assertBefore()
      unwrap(await f.recover(transaction.receipt, "pending"))
      expect((await transaction.apply()).ok).toBe(false)
    } finally {
      await f.dispose()
    }
  })

  test("sqlite_commit_decision_wins_when_commit_marker_was_not_written", async () => {
    // Given
    const f = await fixture()
    try {
      const transaction = unwrap(await prepareManagedLabelPublication(f.input))
      unwrap(await transaction.apply())
      // When
      unwrap(await f.recover(transaction.receipt, "committed"))
      // Then
      await f.assertAfter()
      expect((await f.recover(transaction.receipt, "pending")).ok).toBe(false)
    } finally {
      await f.dispose()
    }
  })

  test("rejects_missing_extra_changed_and_unsafe_membership_before_writes", async () => {
    for (const mutation of ["missing", "extra", "changed", "symlink", "escape", "duplicate"]) {
      // Given
      const f = await fixture()
      try {
        if (mutation === "missing") await rm(join(f.input.activeRoot, "first.lafx"))
        if (mutation === "extra") await writeFile(join(f.input.activeRoot, "extra.lafx"), f.before)
        if (mutation === "changed") await writeFile(join(f.input.activeRoot, "first.lafx"), f.after)
        if (mutation === "symlink") {
          await symlink(f.input.operationDirectory, join(f.input.activeRoot, "link"))
        }
        const input =
          mutation === "escape"
            ? { ...f.input, replacements: [{ relativePath: "../escape.lafx", bytes: f.after }] }
            : mutation === "duplicate"
              ? {
                  ...f.input,
                  expectedLabels: [...f.input.expectedLabels, ...f.input.expectedLabels],
                }
              : f.input
        // When
        const result = await prepareManagedLabelPublication(input)
        // Then
        expect(result.ok).toBe(false)
        expect(await readFile(join(f.input.activeRoot, "nested/second.LAFX"))).toEqual(f.before)
      } finally {
        await f.dispose()
      }
    }
  })

  test("recovery_blocks_third_states_missing_files_and_root_substitution", async () => {
    for (const mutation of ["third", "missing", "root", "unselected"]) {
      // Given
      const f = await fixture()
      try {
        const transaction = unwrap(await prepareManagedLabelPublication(f.input))
        unwrap(await transaction.apply())
        if (mutation === "third") await writeFile(join(f.input.activeRoot, "first.lafx"), "third")
        if (mutation === "missing") await rm(join(f.input.activeRoot, "first.lafx"))
        if (mutation === "unselected")
          await writeFile(join(f.input.activeRoot, "untouched.lafx"), "third")
        if (mutation === "root") {
          await rename(f.input.activeRoot, join(f.root, "original"))
          await mkdir(f.input.activeRoot)
        }
        // When
        const result = await f.recover(transaction.receipt, "pending")
        // Then
        expect(result.ok).toBe(false)
        expect(
          await readFile(
            join(
              mutation === "root" ? join(f.root, "original") : f.input.activeRoot,
              "nested/second.LAFX",
            ),
          ),
        ).toEqual(f.after)
        expect((await readdir(transaction.receipt.operationPath)).length).toBeGreaterThan(0)
      } finally {
        await f.dispose()
      }
    }
  })

  test("mutation_at_replace_observer_is_detected_without_overwriting_it", async () => {
    // Given
    const f = await fixture()
    try {
      const transaction = unwrap(
        await prepareManagedLabelPublication({
          ...f.input,
          beforeStep: async ({ step, path }) => {
            if (step === "replace-live") await writeFile(path, "external edit")
          },
        }),
      )
      // When
      const result = await transaction.apply()
      // Then
      expect(result.ok).toBe(false)
      expect(await readFile(join(f.input.activeRoot, "first.lafx"), "utf8")).toBe("external edit")
      expect((await f.recover(transaction.receipt, "pending")).ok).toBe(false)
    } finally {
      await f.dispose()
    }
  })

  test("all_apply_and_rollback_interruption_boundaries_are_recoverable", async () => {
    // Given: obtain actual transition boundaries, with no timing guesses.
    const baseline = await fixture()
    const steps: ManagedLabelStep[] = []
    let applyCount = 0
    try {
      const transaction = unwrap(await prepareManagedLabelPublication(baseline.input))
      // A fresh recovery cannot apply, so observe through the original handle.
      const traced = await fixture()
      try {
        const handle = unwrap(
          await prepareManagedLabelPublication({
            ...traced.input,
            beforeStep: (step) => {
              steps.push(step)
            },
          }),
        )
        steps.length = 0
        unwrap(await handle.apply())
        applyCount = steps.length
        unwrap(await handle.rollback())
      } finally {
        await traced.dispose()
      }
      unwrap(await transaction.rollback())
    } finally {
      await baseline.dispose()
    }
    expect(applyCount).toBeGreaterThan(4)
    expect(steps.length).toBeGreaterThan(applyCount)
    for (let stop = 0; stop < steps.length; stop += 1) {
      const f = await fixture()
      let armed = false
      let observed = 0
      try {
        const transaction = unwrap(
          await prepareManagedLabelPublication({
            ...f.input,
            beforeStep: () => {
              if (armed && observed++ === stop) throw new Error("simulated interruption")
            },
          }),
        )
        armed = true
        // When
        const apply = await transaction.apply()
        const interrupted = stop < applyCount ? apply : await transaction.rollback()
        // Then
        expect(interrupted.ok).toBe(false)
        unwrap(await f.recover(transaction.receipt, "pending"))
        await f.assertBefore()
        expect((await readdir(f.input.activeRoot)).some((name) => name.endsWith(".tmp"))).toBe(
          false,
        )
      } finally {
        await f.dispose()
      }
    }
  })

  test("every_prepare_interruption_preserves_live_files_and_evidence", async () => {
    for (let stop = 0; stop < 5; stop += 1) {
      // Given
      const f = await fixture()
      let seen = 0
      try {
        // When
        const result = await prepareManagedLabelPublication({
          ...f.input,
          beforeStep: () => {
            if (seen++ === stop) throw new Error("prepare interruption")
          },
        })
        // Then
        expect(result.ok).toBe(false)
        await f.assertBefore()
        expect(await readdir(f.input.operationDirectory)).toEqual([f.input.operationId])
      } finally {
        await f.dispose()
      }
    }
  })

  test("unowned_equal_hash_temps_are_preserved_on_pending_recovery", async () => {
    // Given
    const f = await fixture()
    try {
      const transaction = unwrap(await prepareManagedLabelPublication(f.input))
      const temp = join(f.input.activeRoot, ".managed-test-operation-0-after.tmp")
      await writeFile(temp, f.after)
      // When
      const result = await f.recover(transaction.receipt, "pending")
      // Then
      expect(result.ok).toBe(false)
      expect(await readFile(temp)).toEqual(f.after)
      await f.assertBefore()
    } finally {
      await f.dispose()
    }
  })

  test("new_temp_collision_at_stage_is_not_adopted_even_with_matching_bytes", async () => {
    // Given
    const f = await fixture()
    try {
      const transaction = unwrap(
        await prepareManagedLabelPublication({
          ...f.input,
          beforeStep: async ({ step, path }) => {
            if (step === "stage-replacement") await writeFile(path, f.after)
          },
        }),
      )
      // When
      const result = await transaction.apply()
      // Then
      expect(result.ok).toBe(false)
      await f.assertBefore()
      expect((await f.recover(transaction.receipt, "pending")).ok).toBe(false)
      expect(
        await readFile(join(f.input.activeRoot, ".managed-test-operation-0-after.tmp")),
      ).toEqual(f.after)
    } finally {
      await f.dispose()
    }
  })

  test("corrupted_images_manifest_and_journal_block_without_live_changes", async () => {
    for (const artifact of ["0.before.bin", "0.after.bin", "manifest.json", "apply-started.json"]) {
      // Given
      const f = await fixture()
      try {
        const transaction = unwrap(await prepareManagedLabelPublication(f.input))
        unwrap(await transaction.apply())
        const path = join(transaction.receipt.operationPath, artifact)
        await writeFile(path, "corrupt")
        // When
        const result = await f.recover(transaction.receipt, "pending")
        // Then
        expect(result.ok).toBe(false)
        await f.assertAfter()
        expect(await readFile(path, "utf8")).toBe("corrupt")
      } finally {
        await f.dispose()
      }
    }
  })

  test("manifest_json_is_bounded_and_schema_parsed_even_with_matching_receipt_hash", async () => {
    for (const content of ["{", JSON.stringify({ version: 999 }), " ".repeat(1024 * 1024 + 1)]) {
      // Given
      const f = await fixture()
      try {
        const transaction = unwrap(await prepareManagedLabelPublication(f.input))
        await writeFile(join(transaction.receipt.operationPath, "manifest.json"), content)
        const receipt = {
          ...transaction.receipt,
          manifestSha256: createHash("sha256").update(content).digest("hex"),
        }
        // When
        const result = await f.recover(receipt, "pending")
        // Then
        expect(result.ok).toBe(false)
        await f.assertBefore()
      } finally {
        await f.dispose()
      }
    }
  })

  test("backup_readback_detects_tampering_before_manifest_is_sealed", async () => {
    // Given
    const f = await fixture()
    try {
      // When
      const result = await prepareManagedLabelPublication({
        ...f.input,
        beforeStep: async ({ step }) => {
          if (step === "seal-manifest") {
            await writeFile(
              join(f.input.operationDirectory, f.input.operationId, "0.before.bin"),
              "bad backup",
            )
          }
        },
      })
      // Then
      expect(result.ok).toBe(false)
      await f.assertBefore()
      expect(await readdir(join(f.input.operationDirectory, f.input.operationId))).not.toContain(
        "manifest.json",
      )
    } finally {
      await f.dispose()
    }
  })

  test("native_rename_failure_preserves_live_preimage_and_recovery_copy", async () => {
    // Given
    const f = await fixture()
    try {
      const transaction = unwrap(
        await prepareManagedLabelPublication({
          ...f.input,
          beforeStep: async ({ step }) => {
            if (step === "replace-live") {
              await chmod(join(f.input.activeRoot, "first.lafx"), 0o400)
              await chmod(f.input.activeRoot, 0o500)
            }
          },
        }),
      )
      const backup = join(transaction.receipt.operationPath, "0.before.bin")
      const source = join(f.input.activeRoot, "first.lafx")
      expect((await lstat(backup)).ino).not.toBe((await lstat(source)).ino)
      // When
      const result = await transaction.apply()
      await chmod(f.input.activeRoot, 0o700)
      await chmod(source, 0o600)
      // Then
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error.reason).toMatch(/EACCES|EPERM/u)
      await f.assertBefore()
      expect(await readFile(backup)).toEqual(f.before)
      unwrap(await f.recover(transaction.receipt, "pending"))
      await f.assertBefore()
    } finally {
      await chmod(f.input.activeRoot, 0o700)
      await chmod(join(f.input.activeRoot, "first.lafx"), 0o600)
      await f.dispose()
    }
  })

  test("operation_identity_cannot_be_reused_or_point_at_another_operation", async () => {
    // Given
    const f = await fixture()
    try {
      const transaction = unwrap(await prepareManagedLabelPublication(f.input))
      const manifest = await readFile(join(transaction.receipt.operationPath, "manifest.json"))
      // When
      const duplicate = await prepareManagedLabelPublication(f.input)
      const misplaced = await f.recover({ ...transaction.receipt, operationId: "other" }, "pending")
      // Then
      expect(duplicate.ok).toBe(false)
      expect(misplaced.ok).toBe(false)
      expect(await readFile(join(transaction.receipt.operationPath, "manifest.json"))).toEqual(
        manifest,
      )
      await f.assertBefore()
    } finally {
      await f.dispose()
    }
  })

  test("symlink_roots_and_overlapping_operation_directory_are_rejected", async () => {
    for (const variant of ["root-link", "operations-link", "overlap"]) {
      // Given
      const f = await fixture()
      try {
        const alias = join(f.root, "alias")
        await symlink(
          variant === "root-link" ? f.input.activeRoot : f.input.operationDirectory,
          alias,
        )
        const input = {
          ...f.input,
          ...(variant === "root-link" ? { activeRoot: alias } : {}),
          ...(variant === "operations-link" ? { operationDirectory: alias } : {}),
          ...(variant === "overlap" ? { operationDirectory: f.input.activeRoot } : {}),
        }
        // When
        const result = await prepareManagedLabelPublication(input)
        // Then
        expect(result.ok).toBe(false)
        await f.assertBefore()
      } finally {
        await f.dispose()
      }
    }
  })

  test("committed_recovery_never_rolls_back_a_partial_after_state", async () => {
    // Given
    const f = await fixture()
    let replacements = 0
    try {
      const transaction = unwrap(
        await prepareManagedLabelPublication({
          ...f.input,
          beforeStep: ({ step }) => {
            if (step === "replace-live" && replacements++ === 1)
              throw new Error("stop after first replacement")
          },
        }),
      )
      expect((await transaction.apply()).ok).toBe(false)
      // When
      const result = await f.recover(transaction.receipt, "committed")
      // Then
      expect(result.ok).toBe(false)
      expect(await readFile(join(f.input.activeRoot, "first.lafx"))).toEqual(f.after)
      expect(await readFile(join(f.input.activeRoot, "nested/second.LAFX"))).toEqual(f.before)
    } finally {
      await f.dispose()
    }
  })

  test("corrupted_interrupted_temp_blocks_recovery_and_is_not_removed", async () => {
    // Given
    const f = await fixture()
    try {
      const transaction = unwrap(
        await prepareManagedLabelPublication({
          ...f.input,
          beforeStep: ({ step }) => {
            if (step === "replace-live") throw new Error("staged")
          },
        }),
      )
      expect((await transaction.apply()).ok).toBe(false)
      const temp = join(f.input.activeRoot, ".managed-test-operation-0-after.tmp")
      await writeFile(temp, "third temp state")
      // When
      const result = await f.recover(transaction.receipt, "pending")
      // Then
      expect(result.ok).toBe(false)
      expect(await readFile(temp, "utf8")).toBe("third temp state")
      await f.assertBefore()
    } finally {
      await f.dispose()
    }
  })

  test("fresh_process_recovers_real_crashes_on_both_sides_of_database_commit", async () => {
    for (const decision of ["pending", "committed"] as const) {
      // Given: the child really exits; no handle or memory survives into recovery.
      const f = await fixture()
      try {
        const source = `
          import { prepareManagedLabelPublication } from ${JSON.stringify(fileURLToPath(new URL("../src/managed-label-publication.ts", import.meta.url)))}
          const input = JSON.parse(process.env["MANAGED_TEST_INPUT"])
          const decision = process.env["MANAGED_TEST_DECISION"]
          let replacements = 0
          const prepared = await prepareManagedLabelPublication({
            ...input,
            replacements: input.replacements.map(entry => ({
              relativePath: entry.relativePath,
              bytes: Buffer.from(entry.bytes, "base64"),
            })),
            beforeStep: ({ step, path }) => {
              if (decision === "pending" && step === "replace-live" && replacements++ === 1) process.exit(73)
              if (decision === "committed" && step === "journal" && path.endsWith("committed.json")) process.exit(73)
            },
          })
          if (!prepared.ok) throw new Error(JSON.stringify(prepared.error))
          console.log(JSON.stringify(prepared.value.receipt))
          const applied = await prepared.value.apply()
          if (!applied.ok) throw new Error(JSON.stringify(applied.error))
          const committed = await prepared.value.markCommitted()
          if (!committed.ok) throw new Error(JSON.stringify(committed.error))
          process.exit(99)
        `
        const child = Bun.spawn([process.execPath, "--eval", source], {
          env: {
            ...process.env,
            MANAGED_TEST_DECISION: decision,
            MANAGED_TEST_INPUT: JSON.stringify({
              ...f.input,
              replacements: f.input.replacements.map((entry) => ({
                relativePath: entry.relativePath,
                bytes: entry.bytes.toString("base64"),
              })),
            }),
          },
          stdout: "pipe",
          stderr: "pipe",
        })
        try {
          const [exit, stdout, stderr] = await Promise.all([
            child.exited,
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
          ])
          expect(stderr).toBe("")
          expect(exit).toBe(73)
          const receipt = z
            .object({
              operationId: z.string(),
              operationPath: z.string(),
              manifestSha256: z.string(),
            })
            .strict()
            .parse(JSON.parse(stdout))
          // When
          unwrap(await f.recover(receipt, decision))
          // Then
          if (decision === "pending") await f.assertBefore()
          else await f.assertAfter()
        } finally {
          child.kill()
          await child.exited
        }
      } finally {
        await f.dispose()
      }
    }
  })

  test("cleanup_interruption_can_be_recovered_without_deleting_unrelated_files", async () => {
    // Given
    const f = await fixture()
    try {
      const transaction = unwrap(
        await prepareManagedLabelPublication({
          ...f.input,
          beforeStep: ({ step }) => {
            if (step === "replace-live") throw new Error("staged only")
          },
        }),
      )
      expect((await transaction.apply()).ok).toBe(false)
      expect(
        (
          await f.recover(transaction.receipt, "pending", ({ step }) => {
            if (step === "cleanup-temp") throw new Error("cleanup interrupted")
          })
        ).ok,
      ).toBe(false)
      // When
      unwrap(await f.recover(transaction.receipt, "pending"))
      // Then
      await f.assertBefore()
      expect((await readdir(f.input.activeRoot)).sort()).toEqual([
        "first.lafx",
        "nested",
        "notes.txt",
        "untouched.lafx",
      ])
    } finally {
      await f.dispose()
    }
  })

  for (const decision of ["pending", "committed"] as const) {
    test(`restore_only_addition_recovers_from_${decision}_DB_fact`, async () => {
      // Given
      const f = await fixture()
      try {
        const restoredPath = join(f.input.activeRoot, "first.lafx")
        await rm(restoredPath)
        const transaction = unwrap(
          await prepareManagedLabelPublication({
            ...f.input,
            expectedLabels: f.input.expectedLabels.filter(
              (label) => label.relativePath !== "first.lafx",
            ),
            replacements: [],
            restoreAdditions: [{ relativePath: "first.lafx", bytes: f.before }],
          }),
        )
        unwrap(await transaction.apply())
        // When
        unwrap(await f.recover(transaction.receipt, decision))
        // Then
        if (decision === "committed") expect(await readFile(restoredPath)).toEqual(f.before)
        else await expect(lstat(restoredPath)).rejects.toMatchObject({ code: "ENOENT" })
        expect(await readFile(join(f.input.activeRoot, "untouched.lafx"))).toEqual(f.before)
        expect(await readFile(join(f.input.activeRoot, "nested/second.LAFX"))).toEqual(f.before)
      } finally {
        await f.dispose()
      }
    })
  }

  test("restore_addition_never_replaces_a_file_created_after_preparation", async () => {
    // Given
    const f = await fixture()
    try {
      const restoredPath = join(f.input.activeRoot, "first.lafx")
      await rm(restoredPath)
      const third = Buffer.from("external new file")
      const transaction = unwrap(
        await prepareManagedLabelPublication({
          ...f.input,
          expectedLabels: f.input.expectedLabels.filter(
            (label) => label.relativePath !== "first.lafx",
          ),
          replacements: [],
          restoreAdditions: [{ relativePath: "first.lafx", bytes: f.before }],
          beforeStep: async ({ step }) => {
            if (step === "replace-live") await writeFile(restoredPath, third)
          },
        }),
      )
      // When
      expect((await transaction.apply()).ok).toBe(false)
      // Then
      expect((await transaction.rollback()).ok).toBe(false)
      expect(await readFile(restoredPath)).toEqual(third)
    } finally {
      await f.dispose()
    }
  })
})
