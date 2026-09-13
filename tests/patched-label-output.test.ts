import { describe, expect, test } from "bun:test"
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { classifyExpiry } from "../src/expiry-policy.ts"
import { parseInventoryTable } from "../src/inventory-table.ts"
import type { LabelFile } from "../src/label-inventory.ts"
import { scanLabelFolder } from "../src/label-inventory.ts"
import { matchLabelsToInventory } from "../src/label-matching.ts"
import type { LabelPatch } from "../src/label-patch.ts"
import {
  PATCHED_LABEL_DIRECTORY_NAME,
  writePatchedLabelDirectory,
} from "../src/patched-label-output.ts"
import { preparePatchedLabels } from "../src/patched-label-preparation.ts"
import { makeEditableLafxTestFixture, makeLafxTestFixture } from "./lafx-test-fixture.ts"

type PatchedOutputFixture = {
  readonly labelRoot: string
  readonly labels: readonly LabelFile[]
  readonly outputDirectory: string
  readonly patches: readonly LabelPatch[]
  readonly root: string
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  )
}

async function createFixture(invalidFirstLabel = false): Promise<PatchedOutputFixture> {
  const root = await mkdtemp(join(tmpdir(), "kindmeat-patched-labels-"))
  const labelRoot = join(root, "labels")
  const outputDirectory = join(root, "output")
  await mkdir(join(labelRoot, "돼지고기"), { recursive: true })
  await writeFile(
    join(labelRoot, "돼지고기", "수입삼겹살(구이용)500g.lafx"),
    invalidFirstLabel ? makeLafxTestFixture("수정 위치 없음") : makeEditableLafxTestFixture(),
  )
  await writeFile(
    join(labelRoot, "돼지고기", "수입삼겹살(숯불용)500g.lafx"),
    makeEditableLafxTestFixture(),
  )
  await writeFile(join(labelRoot, "돼지고기", "항정살500g.lafx"), makeEditableLafxTestFixture())
  const inventory = parseInventoryTable([
    ["품목", "상품명", "원산지", "이력번호"],
    ["수입 돼지고기", "수입삼겹살", "독일", "915047900063"],
    ["수입 돼지고기", "항정살", "칠레", "912009700435"],
  ])
  if (!inventory.ok) {
    throw new Error(JSON.stringify(inventory.error))
  }
  const scanned = await scanLabelFolder(labelRoot)
  if (!scanned.ok) {
    throw new Error(JSON.stringify(scanned.error))
  }
  const matching = matchLabelsToInventory(scanned.labels, inventory.rows)
  if (!matching.ok) {
    throw new Error(JSON.stringify(matching.error))
  }
  const manufacturingDate = Temporal.PlainDate.from("2026-09-01")
  const expiry = classifyExpiry({
    manufacturingDate,
    printedDuration: { unit: "months", value: 6 },
    slaughterStartDate: Temporal.PlainDate.from("2025-05-01"),
  })
  const patches: readonly LabelPatch[] = matching.matches
    .filter((match) => String(match.inventory.productName) === "수입삼겹살")
    .map((match) => ({
      label: match.label,
      values: {
        historyNumber: String(match.inventory.historyNumber),
        kind: "history_and_dates",
        manufacturingDate,
        practicalExpiry: expiry.practicalExpiry,
      },
    }))
  return { labelRoot, labels: scanned.labels, outputDirectory, patches, root }
}

describe("writePatchedLabelDirectory", () => {
  test("production_preparation_attaches_a_passing_byte_audit_to_each_edit", async () => {
    const fixture = await createFixture()
    try {
      const result = await preparePatchedLabels({
        labels: fixture.labels,
        patches: fixture.patches,
        sourceRootPath: fixture.labelRoot,
      })

      if (!result.ok) {
        throw new Error(`Expected prepared labels, received ${JSON.stringify(result.error)}`)
      }
      expect(result.labels).toHaveLength(2)
      expect(result.labels.every((label) => label.bytes.length > 0)).toBe(true)
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("rejects_an_output_directory_inside_the_source_tree", async () => {
    const fixture = await createFixture()
    const unsafeOutput = join(fixture.labelRoot, "generated")
    try {
      const result = await writePatchedLabelDirectory({
        labels: fixture.labels,
        outputDirectory: unsafeOutput,
        patches: fixture.patches,
        sessionId: "session-001",
        sourceRootPath: fixture.labelRoot,
      })

      expect(result).toEqual({ ok: false, error: { kind: "invalid_output_path" } })
      expect(await exists(unsafeOutput)).toBe(false)
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("rejects_a_source_tree_that_is_the_managed_output_directory", async () => {
    const fixture = await createFixture()
    const managedSource = join(fixture.root, PATCHED_LABEL_DIRECTORY_NAME)
    await mkdir(managedSource)
    const sourceFile = join(managedSource, "원본.lafx")
    await writeFile(sourceFile, "must stay")
    try {
      const result = await writePatchedLabelDirectory({
        labels: [],
        outputDirectory: fixture.root,
        patches: [],
        sessionId: "session-001",
        sourceRootPath: managedSource,
      })

      expect(result).toEqual({ ok: false, error: { kind: "invalid_output_path" } })
      expect(await readFile(sourceFile, "utf8")).toBe("must stay")
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("rejects_an_ancestor_symlink_alias_of_the_managed_source", async () => {
    const fixture = await createFixture()
    const actualOutput = join(fixture.root, "actual-output")
    const managedSource = join(actualOutput, PATCHED_LABEL_DIRECTORY_NAME)
    const aliasOutput = join(fixture.root, "output-alias")
    await mkdir(managedSource, { recursive: true })
    await writeFile(join(managedSource, "원본.lafx"), "must stay")
    await symlink(actualOutput, aliasOutput, "dir")
    try {
      const result = await writePatchedLabelDirectory({
        labels: [],
        outputDirectory: aliasOutput,
        patches: [],
        sessionId: "session-001",
        sourceRootPath: managedSource,
      })

      expect(result).toEqual({ ok: false, error: { kind: "invalid_output_path" } })
      expect(await readFile(join(managedSource, "원본.lafx"), "utf8")).toBe("must stay")
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("rejects_archive_paths_that_overlap_managed_publication_paths", async () => {
    const fixture = await createFixture()
    const baseName = PATCHED_LABEL_DIRECTORY_NAME
    const unsafeArchives = [
      join(fixture.outputDirectory, baseName),
      join(fixture.outputDirectory, `.${baseName}.session-001.tmp`),
      join(fixture.outputDirectory, `.${baseName}.previous.session-001`),
    ]
    try {
      for (const archiveDirectory of unsafeArchives) {
        const result = await writePatchedLabelDirectory({
          archiveDirectory,
          labels: fixture.labels,
          outputDirectory: fixture.outputDirectory,
          patches: fixture.patches,
          sessionId: "session-001",
          sourceRootPath: fixture.labelRoot,
        })

        expect(result).toEqual({ ok: false, error: { kind: "invalid_output_path" } })
      }
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("publishes_only_successfully_modified_label_copies", async () => {
    const fixture = await createFixture()
    const sourceBytes = await Promise.all(
      fixture.labels.map((label) => readFile(label.absolutePath)),
    )
    try {
      const result = await writePatchedLabelDirectory({
        labels: fixture.labels,
        outputDirectory: fixture.outputDirectory,
        patches: fixture.patches,
        sessionId: "session-001",
        sourceRootPath: fixture.labelRoot,
      })

      if (!result.ok || result.currentPath === null) {
        throw new Error("Expected safely published label copies")
      }
      expect(result.archivedPath).toBeNull()
      expect(result.copiedCount).toBe(0)
      expect(result.editedCount).toBe(2)
      expect(result.failedFiles).toEqual([])
      expect(result.modifiedFiles).toEqual([
        "돼지고기/수입삼겹살(구이용)500g.lafx",
        "돼지고기/수입삼겹살(숯불용)500g.lafx",
      ])
      expect(await exists(join(result.currentPath, "돼지고기", "항정살500g.lafx"))).toBe(false)
      for (const [index, label] of fixture.labels.entries()) {
        const source = sourceBytes[index]
        if (source === undefined) {
          throw new Error(`Missing source snapshot for ${label.relativePath}`)
        }
        expect(await readFile(label.absolutePath)).toEqual(source)
      }
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("reports_one_ambiguous_edit_and_publishes_the_other_safe_copy", async () => {
    const fixture = await createFixture(true)
    try {
      const result = await writePatchedLabelDirectory({
        labels: fixture.labels,
        outputDirectory: fixture.outputDirectory,
        patches: fixture.patches,
        sessionId: "session-001",
        sourceRootPath: fixture.labelRoot,
      })

      if (!result.ok) {
        throw new Error(`Expected partial publish, received ${JSON.stringify(result.error)}`)
      }
      expect(result.editedCount).toBe(1)
      expect(result.failedFiles).toEqual([
        {
          reason: "editable_fields_not_unique",
          relativePath: "돼지고기/수입삼겹살(구이용)500g.lafx",
        },
      ])
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("leaves_the_previous_output_untouched_when_every_patch_fails", async () => {
    const fixture = await createFixture(true)
    const secondPatch = fixture.patches[1]
    if (secondPatch === undefined) {
      throw new Error("Expected a second patch")
    }
    await writeFile(secondPatch.label.absolutePath, makeLafxTestFixture("수정 위치 없음"))
    const rescanned = await scanLabelFolder(fixture.labelRoot)
    if (!rescanned.ok) {
      throw new Error(JSON.stringify(rescanned.error))
    }
    const labelsByPath = new Map(rescanned.labels.map((label) => [label.relativePath, label]))
    const patches = fixture.patches.map((patch) => ({
      ...patch,
      label: labelsByPath.get(patch.label.relativePath) ?? patch.label,
    }))
    const currentPath = join(fixture.outputDirectory, PATCHED_LABEL_DIRECTORY_NAME)
    await mkdir(currentPath, { recursive: true })
    await writeFile(join(currentPath, "previous.lafx"), "previous")
    try {
      const result = await writePatchedLabelDirectory({
        labels: rescanned.labels,
        outputDirectory: fixture.outputDirectory,
        patches,
        sessionId: "session-001",
        sourceRootPath: fixture.labelRoot,
      })

      if (!result.ok) {
        throw new Error(`Expected no-output success, received ${JSON.stringify(result.error)}`)
      }
      expect(result.currentPath).toBeNull()
      expect(result.editedCount).toBe(0)
      expect(result.failedFiles).toHaveLength(2)
      expect(await readFile(join(currentPath, "previous.lafx"), "utf8")).toBe("previous")
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("archives_the_previous_complete_tree_before_publishing_the_next_one", async () => {
    const fixture = await createFixture()
    try {
      const first = await writePatchedLabelDirectory({
        labels: fixture.labels,
        outputDirectory: fixture.outputDirectory,
        patches: fixture.patches,
        sessionId: "session-001",
        sourceRootPath: fixture.labelRoot,
      })
      if (!first.ok || first.currentPath === null) {
        throw new Error("Expected the first output")
      }
      const firstBytes = await readFile(
        join(first.currentPath, fixture.patches[0]?.label.relativePath ?? ""),
      )

      const second = await writePatchedLabelDirectory({
        labels: fixture.labels,
        outputDirectory: fixture.outputDirectory,
        patches: fixture.patches,
        sessionId: "session-002",
        sourceRootPath: fixture.labelRoot,
      })

      expect(second.ok).toBe(true)
      if (second.ok && second.archivedPath !== null) {
        expect(second.archivedOutputs).toEqual([
          {
            fromPath: first.currentPath,
            toPath: join(second.archivedPath, PATCHED_LABEL_DIRECTORY_NAME),
          },
        ])
        expect(
          await readFile(
            join(
              second.archivedPath,
              PATCHED_LABEL_DIRECTORY_NAME,
              fixture.patches[0]?.label.relativePath ?? "",
            ),
          ),
        ).toEqual(firstBytes)
      }
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("post_swap_mutation_restores_the_previous_complete_tree", async () => {
    const fixture = await createFixture()
    try {
      const first = await writePatchedLabelDirectory({
        labels: fixture.labels,
        outputDirectory: fixture.outputDirectory,
        patches: fixture.patches,
        sessionId: "post-swap-first",
        sourceRootPath: fixture.labelRoot,
      })
      if (!first.ok || first.currentPath === null) {
        throw new Error("Expected the first output")
      }
      const relativePath = fixture.patches[0]?.label.relativePath ?? ""
      const firstBytes = await readFile(join(first.currentPath, relativePath))

      const second = await writePatchedLabelDirectory({
        afterPublicationSwap: async (currentPath) => {
          await writeFile(join(currentPath, "unexpected.exe"), "unexpected")
        },
        labels: fixture.labels,
        outputDirectory: fixture.outputDirectory,
        patches: fixture.patches,
        sessionId: "post-swap-second",
        sourceRootPath: fixture.labelRoot,
      })

      expect(second.ok).toBe(false)
      if (second.ok) {
        throw new Error("Expected post-swap mutation to block publication")
      }
      expect(second.error.kind).toBe("output_failed")
      expect(await readFile(join(first.currentPath, relativePath))).toEqual(firstBytes)
      await expect(access(join(first.currentPath, "unexpected.exe"))).rejects.toMatchObject({
        code: "ENOENT",
      })
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("archives_legacy_label_folders_and_uses_the_manufacturing_date_in_the_new_name", async () => {
    const fixture = await createFixture()
    const archiveDirectory = join(fixture.root, "selected-archive")
    const legacyDirectory = join(fixture.outputDirectory, PATCHED_LABEL_DIRECTORY_NAME)
    const datedDirectory = join(fixture.outputDirectory, `${PATCHED_LABEL_DIRECTORY_NAME}_26.08.16`)
    await mkdir(legacyDirectory, { recursive: true })
    await mkdir(datedDirectory, { recursive: true })
    await writeFile(join(legacyDirectory, "legacy.lafx"), "legacy")
    await writeFile(join(datedDirectory, "dated.lafx"), "dated")
    try {
      const result = await writePatchedLabelDirectory({
        archiveDirectory,
        labels: fixture.labels,
        outputDate: Temporal.PlainDate.from("2026-08-17"),
        outputDirectory: fixture.outputDirectory,
        patches: fixture.patches,
        sessionId: "session-archive",
        sourceRootPath: fixture.labelRoot,
      })

      expect(result.ok).toBe(true)
      if (result.ok && result.currentPath !== null && result.archivedPath !== null) {
        expect(result.archivedCount).toBe(2)
        expect(result.currentPath).toBe(
          join(fixture.outputDirectory, `${PATCHED_LABEL_DIRECTORY_NAME}_26.08.17`),
        )
        expect(
          await readFile(
            join(result.archivedPath, PATCHED_LABEL_DIRECTORY_NAME, "legacy.lafx"),
            "utf8",
          ),
        ).toBe("legacy")
        expect(
          await readFile(
            join(result.archivedPath, `${PATCHED_LABEL_DIRECTORY_NAME}_26.08.16`, "dated.lafx"),
            "utf8",
          ),
        ).toBe("dated")
      }
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("fails_closed_without_moving_or_deleting_interrupted_output_entries", async () => {
    const fixture = await createFixture()
    const recoveryPath = join(
      fixture.outputDirectory,
      `.${PATCHED_LABEL_DIRECTORY_NAME}.previous.session-crash`,
    )
    const temporaryPath = join(
      fixture.outputDirectory,
      `.${PATCHED_LABEL_DIRECTORY_NAME}.session-crash.tmp`,
    )
    await mkdir(recoveryPath, { recursive: true })
    await mkdir(temporaryPath, { recursive: true })
    await writeFile(join(recoveryPath, "previous.lafx"), "previous")
    await writeFile(join(temporaryPath, "partial.lafx"), "partial")
    try {
      const canonicalRecoveryPath = join(
        await realpath(fixture.outputDirectory),
        `.${PATCHED_LABEL_DIRECTORY_NAME}.previous.session-crash`,
      )
      const result = await writePatchedLabelDirectory({
        labels: fixture.labels,
        outputDirectory: fixture.outputDirectory,
        patches: fixture.patches,
        sessionId: "session-002",
        sourceRootPath: fixture.labelRoot,
      })

      expect(result).toEqual({
        ok: false,
        error: { kind: "recovery_failed", recoveryPath: canonicalRecoveryPath },
      })
      expect(await readFile(join(recoveryPath, "previous.lafx"), "utf8")).toBe("previous")
      expect(await readFile(join(temporaryPath, "partial.lafx"), "utf8")).toBe("partial")
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })
})
