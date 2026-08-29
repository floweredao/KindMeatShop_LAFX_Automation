import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  createLabelSourceOverlay,
  type LabelSourceOverlay,
  type LabelSourceOverlayResult,
  verifyOverlaySources,
} from "../src/label-source-overlay.ts"

type OverlayFixture = {
  readonly currentRoot: string
  readonly originalRoot: string
  readonly outputRoot: string
  readonly root: string
  readonly stagingParent: string
}

async function createFixture(): Promise<OverlayFixture> {
  const root = await mkdtemp(join(tmpdir(), "kindmeat-label-overlay-"))
  const originalRoot = join(root, "original")
  const currentRoot = join(root, "current")
  const outputRoot = join(root, "output")
  const stagingParent = join(root, "private-staging")
  await Promise.all([
    mkdir(originalRoot),
    mkdir(currentRoot),
    mkdir(outputRoot),
    mkdir(stagingParent),
  ])
  return { currentRoot, originalRoot, outputRoot, root, stagingParent }
}

async function addLabel(root: string, relativePath: string, bytes: string): Promise<void> {
  const path = join(root, ...relativePath.split("/"))
  await mkdir(join(path, ".."), { recursive: true })
  await writeFile(path, bytes)
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}

async function rootIdentity(path: string): Promise<string> {
  const canonicalPath = await realpath(path)
  const metadata = await lstat(canonicalPath)
  return `${metadata.dev}:${metadata.ino}`
}

async function createOriginalOnlyOverlay(
  fixture: OverlayFixture,
  stagingParentPath = fixture.stagingParent,
): Promise<LabelSourceOverlayResult> {
  return createLabelSourceOverlay({
    original: {
      rootIdentity: await rootIdentity(fixture.originalRoot),
      rootPath: fixture.originalRoot,
    },
    outputRootPaths: [fixture.outputRoot],
    resolveRootIdentity: rootIdentity,
    stagingParentPath,
  })
}

async function createOverlay(fixture: OverlayFixture): Promise<LabelSourceOverlayResult> {
  return createLabelSourceOverlay({
    current: {
      rootIdentity: await rootIdentity(fixture.currentRoot),
      rootPath: fixture.currentRoot,
    },
    original: {
      rootIdentity: await rootIdentity(fixture.originalRoot),
      rootPath: fixture.originalRoot,
    },
    outputRootPaths: [fixture.outputRoot],
    resolveRootIdentity: rootIdentity,
    stagingParentPath: fixture.stagingParent,
  })
}

async function removeFixture(fixture: OverlayFixture, overlay?: LabelSourceOverlay): Promise<void> {
  await overlay?.cleanup()
  await rm(fixture.root, { force: true, recursive: true })
}

describe("label source overlay", () => {
  test("current_overrides_original_while_original_only_labels_are_retained", async () => {
    // Given
    const fixture = await createFixture()
    await addLabel(fixture.originalRoot, "나중.lafx", "original-overridden")
    await addLabel(fixture.originalRoot, "먼저.lafx", "original-only")
    await addLabel(fixture.currentRoot, "나중.lafx", "current")
    let overlay: LabelSourceOverlay | undefined

    try {
      // When
      const result = await createOverlay(fixture)

      // Then
      expect(result.ok).toBe(true)
      if (!result.ok) return
      overlay = result.overlay
      expect(await readFile(join(overlay.stagingRootPath, "나중.lafx"), "utf8")).toBe("current")
      expect(await readFile(join(overlay.stagingRootPath, "먼저.lafx"), "utf8")).toBe(
        "original-only",
      )
      expect(overlay.manifest.files).toEqual([
        {
          currentSha256: sha256("current"),
          originalSha256: sha256("original-overridden"),
          relativePath: "나중.lafx",
          selectedSha256: sha256("current"),
          selectedSize: "current".length,
          selectedSource: "current",
        },
        {
          currentSha256: null,
          originalSha256: sha256("original-only"),
          relativePath: "먼저.lafx",
          selectedSha256: sha256("original-only"),
          selectedSize: "original-only".length,
          selectedSource: "original",
        },
      ])
    } finally {
      await removeFixture(fixture, overlay)
    }
  })

  test("current_only_label_is_rejected_by_default", async () => {
    // Given
    const fixture = await createFixture()
    await addLabel(fixture.originalRoot, "known.lafx", "known")
    await addLabel(fixture.currentRoot, "unknown.lafx", "unknown")

    try {
      // When
      const result = await createOverlay(fixture)

      // Then
      expect(result).toEqual({
        error: { kind: "current_only_file", relativePath: "unknown.lafx" },
        ok: false,
      })
      expect(await readdir(fixture.stagingParent)).toEqual([])
    } finally {
      await removeFixture(fixture)
    }
  })

  test("original_root_identity_mismatch_is_rejected", async () => {
    // Given
    const fixture = await createFixture()
    await addLabel(fixture.originalRoot, "known.lafx", "known")

    try {
      // When
      const result = await createLabelSourceOverlay({
        original: { rootIdentity: "wrong-root", rootPath: fixture.originalRoot },
        outputRootPaths: [fixture.outputRoot],
        resolveRootIdentity: rootIdentity,
        stagingParentPath: fixture.stagingParent,
      })

      // Then
      expect(result).toEqual({
        error: { kind: "root_identity_mismatch", source: "original" },
        ok: false,
      })
    } finally {
      await removeFixture(fixture)
    }
  })

  test("current_root_identity_mismatch_is_rejected", async () => {
    // Given
    const fixture = await createFixture()
    await addLabel(fixture.originalRoot, "known.lafx", "known")
    await addLabel(fixture.currentRoot, "known.lafx", "current")

    try {
      // When
      const result = await createLabelSourceOverlay({
        current: { rootIdentity: "wrong-root", rootPath: fixture.currentRoot },
        original: {
          rootIdentity: await rootIdentity(fixture.originalRoot),
          rootPath: fixture.originalRoot,
        },
        outputRootPaths: [fixture.outputRoot],
        resolveRootIdentity: rootIdentity,
        stagingParentPath: fixture.stagingParent,
      })

      // Then
      expect(result).toEqual({
        error: { kind: "root_identity_mismatch", source: "current" },
        ok: false,
      })
    } finally {
      await removeFixture(fixture)
    }
  })

  test("staging_parent_inside_a_source_or_output_root_is_rejected", async () => {
    // Given
    const fixture = await createFixture()
    await addLabel(fixture.originalRoot, "known.lafx", "known")
    await addLabel(fixture.currentRoot, "known.lafx", "current")
    const nestedParents = [
      join(fixture.originalRoot, "staging"),
      join(fixture.currentRoot, "staging"),
      join(fixture.outputRoot, "staging"),
    ]
    await Promise.all(nestedParents.map((path) => mkdir(path)))

    try {
      for (const stagingParentPath of nestedParents) {
        // When
        const result = await createLabelSourceOverlay({
          current: {
            rootIdentity: await rootIdentity(fixture.currentRoot),
            rootPath: fixture.currentRoot,
          },
          original: {
            rootIdentity: await rootIdentity(fixture.originalRoot),
            rootPath: fixture.originalRoot,
          },
          outputRootPaths: [fixture.outputRoot],
          resolveRootIdentity: rootIdentity,
          stagingParentPath,
        })

        // Then
        expect(result).toEqual({ error: { kind: "unsafe_staging_parent" }, ok: false })
        expect(await readdir(stagingParentPath)).toEqual([])
      }
    } finally {
      await removeFixture(fixture)
    }
  })

  test("output_root_overlapping_a_source_root_is_rejected", async () => {
    // Given
    const fixture = await createFixture()
    await addLabel(fixture.originalRoot, "known.lafx", "known")
    await addLabel(fixture.currentRoot, "known.lafx", "current")

    try {
      for (const outputRootPath of [fixture.originalRoot, join(fixture.currentRoot, "nested")]) {
        // When
        const result = await createLabelSourceOverlay({
          current: {
            rootIdentity: await rootIdentity(fixture.currentRoot),
            rootPath: fixture.currentRoot,
          },
          original: {
            rootIdentity: await rootIdentity(fixture.originalRoot),
            rootPath: fixture.originalRoot,
          },
          outputRootPaths: [outputRootPath],
          resolveRootIdentity: rootIdentity,
          stagingParentPath: fixture.stagingParent,
        })

        // Then
        expect(result).toEqual({ error: { kind: "unsafe_output_root" }, ok: false })
      }
      expect(await readdir(fixture.stagingParent)).toEqual([])
    } finally {
      await removeFixture(fixture)
    }
  })

  test("explicitly_allows_a_trusted_current_root_inside_the_output_root", async () => {
    // Given
    const fixture = await createFixture()
    const trustedCurrentRoot = join(fixture.outputRoot, "이력번호(라벨지)_26.09.01")
    await mkdir(trustedCurrentRoot)
    await addLabel(fixture.originalRoot, "known.lafx", "original")
    await addLabel(trustedCurrentRoot, "known.lafx", "current")
    let overlay: LabelSourceOverlay | undefined

    try {
      // When
      const result = await createLabelSourceOverlay({
        allowCurrentInsideOutputRoot: true,
        current: {
          rootIdentity: await rootIdentity(trustedCurrentRoot),
          rootPath: trustedCurrentRoot,
        },
        original: {
          rootIdentity: await rootIdentity(fixture.originalRoot),
          rootPath: fixture.originalRoot,
        },
        outputRootPaths: [fixture.outputRoot],
        resolveRootIdentity: rootIdentity,
        stagingParentPath: fixture.stagingParent,
      })

      // Then
      expect(result.ok).toBe(true)
      if (!result.ok) return
      overlay = result.overlay
      expect(await readFile(join(overlay.stagingRootPath, "known.lafx"), "utf8")).toBe("current")
      expect(overlay.manifest.files[0]?.selectedSource).toBe("current")
    } finally {
      await removeFixture(fixture, overlay)
    }
  })

  test("source_mutation_after_scan_is_rejected_and_removes_the_staging_directory", async () => {
    // Given
    const fixture = await createFixture()
    const relativePath = "race.lafx"
    await addLabel(fixture.originalRoot, relativePath, "before")
    await writeFile(join(fixture.stagingParent, "keep.txt"), "keep")

    try {
      // When
      const result = await createLabelSourceOverlay({
        beforeRead: async (candidate) => {
          if (candidate.relativePath === relativePath) {
            await writeFile(join(fixture.originalRoot, relativePath), "after")
          }
        },
        original: {
          rootIdentity: await rootIdentity(fixture.originalRoot),
          rootPath: fixture.originalRoot,
        },
        outputRootPaths: [fixture.outputRoot],
        resolveRootIdentity: rootIdentity,
        stagingParentPath: fixture.stagingParent,
      })

      // Then
      expect(result).toEqual({
        error: { kind: "source_changed", relativePath, source: "original" },
        ok: false,
      })
      expect(await readdir(fixture.stagingParent)).toEqual(["keep.txt"])
    } finally {
      await removeFixture(fixture)
    }
  })

  test("staging_root_replaced_by_a_symlink_before_copy_is_rejected", async () => {
    // Given
    const fixture = await createFixture()
    const relativePath = "race.lafx"
    const outside = join(fixture.root, "outside")
    await addLabel(fixture.originalRoot, relativePath, "original")
    await mkdir(outside)

    try {
      // When
      const result = await createLabelSourceOverlay({
        beforeRead: async () => {
          const [stagingName] = await readdir(fixture.stagingParent)
          if (stagingName === undefined) throw new Error("staging root was not created")
          const stagingRoot = join(fixture.stagingParent, stagingName)
          await rm(stagingRoot, { force: true, recursive: true })
          await symlink(outside, stagingRoot, "dir")
        },
        original: {
          rootIdentity: await rootIdentity(fixture.originalRoot),
          rootPath: fixture.originalRoot,
        },
        outputRootPaths: [fixture.outputRoot],
        resolveRootIdentity: rootIdentity,
        stagingParentPath: fixture.stagingParent,
      })

      // Then
      expect(result).toEqual({ error: { kind: "staging_failed" }, ok: false })
      expect(await readdir(outside)).toEqual([])
      expect(await readdir(fixture.stagingParent)).toEqual([])
    } finally {
      await removeFixture(fixture)
    }
  })

  test("staging_subdirectory_replaced_by_a_symlink_before_copy_is_rejected", async () => {
    // Given
    const fixture = await createFixture()
    const relativePath = "nested/race.lafx"
    const outside = join(fixture.root, "outside")
    await addLabel(fixture.originalRoot, relativePath, "original")
    await mkdir(outside)

    try {
      // When
      const result = await createLabelSourceOverlay({
        beforeRead: async () => {
          const [stagingName] = await readdir(fixture.stagingParent)
          if (stagingName === undefined) throw new Error("staging root was not created")
          await symlink(outside, join(fixture.stagingParent, stagingName, "nested"), "dir")
        },
        original: {
          rootIdentity: await rootIdentity(fixture.originalRoot),
          rootPath: fixture.originalRoot,
        },
        outputRootPaths: [fixture.outputRoot],
        resolveRootIdentity: rootIdentity,
        stagingParentPath: fixture.stagingParent,
      })

      // Then
      expect(result).toEqual({ error: { kind: "staging_failed" }, ok: false })
      expect(await readdir(outside)).toEqual([])
      expect(await readdir(fixture.stagingParent)).toEqual([])
    } finally {
      await removeFixture(fixture)
    }
  })

  test("staging_subdirectory_replaced_after_validation_writes_no_external_bytes", async () => {
    // Given
    const fixture = await createFixture()
    const relativePath = "nested/race.lafx"
    const outside = join(fixture.root, "outside")
    await addLabel(fixture.originalRoot, relativePath, "original")
    await mkdir(outside)

    try {
      // When
      const result = await createLabelSourceOverlay({
        beforeWrite: async () => {
          const [stagingName] = await readdir(fixture.stagingParent)
          if (stagingName === undefined) throw new Error("staging root was not created")
          const nested = join(fixture.stagingParent, stagingName, "nested")
          await rm(nested, { force: true, recursive: true })
          await symlink(outside, nested, "dir")
        },
        original: {
          rootIdentity: await rootIdentity(fixture.originalRoot),
          rootPath: fixture.originalRoot,
        },
        outputRootPaths: [fixture.outputRoot],
        resolveRootIdentity: rootIdentity,
        stagingParentPath: fixture.stagingParent,
      })

      // Then
      expect(result).toEqual({ error: { kind: "staging_failed" }, ok: false })
      expect(await readdir(outside)).toEqual([])
      expect(await readdir(fixture.stagingParent)).toEqual([])
    } finally {
      await removeFixture(fixture)
    }
  })

  test("original_mutation_before_verification_is_rejected", async () => {
    // Given
    const fixture = await createFixture()
    const relativePath = "verify.lafx"
    await addLabel(fixture.originalRoot, relativePath, "before")
    const created = await createOriginalOnlyOverlay(fixture)
    expect(created.ok).toBe(true)
    if (!created.ok) {
      await removeFixture(fixture)
      return
    }

    try {
      // When
      const verification = await verifyOverlaySources(created.overlay, {
        beforeVerify: async () => {
          await writeFile(join(fixture.originalRoot, relativePath), "after")
        },
      })

      // Then
      expect(verification).toEqual({
        error: { kind: "source_changed", source: "original" },
        ok: false,
      })
    } finally {
      await removeFixture(fixture, created.overlay)
    }
  })

  test("original_mutation_of_an_overridden_path_before_verification_is_rejected", async () => {
    // Given
    const fixture = await createFixture()
    const relativePath = "shared.lafx"
    await addLabel(fixture.originalRoot, relativePath, "original")
    await addLabel(fixture.currentRoot, relativePath, "current")
    const created = await createOverlay(fixture)
    expect(created.ok).toBe(true)
    if (!created.ok) {
      await removeFixture(fixture)
      return
    }

    try {
      // When
      await writeFile(join(fixture.originalRoot, relativePath), "original-mutated")
      const verification = await verifyOverlaySources(created.overlay)

      // Then
      expect(verification).toEqual({
        error: { kind: "source_changed", source: "original" },
        ok: false,
      })
    } finally {
      await removeFixture(fixture, created.overlay)
    }
  })

  test("current_mutation_or_disappearance_before_verification_is_rejected", async () => {
    // Given
    const fixture = await createFixture()
    await addLabel(fixture.originalRoot, "shared.lafx", "original")
    await addLabel(fixture.currentRoot, "shared.lafx", "current")
    const created = await createOverlay(fixture)
    expect(created.ok).toBe(true)
    if (!created.ok) {
      await removeFixture(fixture)
      return
    }

    try {
      // When
      await writeFile(join(fixture.currentRoot, "shared.lafx"), "current-mutated")
      const mutated = await verifyOverlaySources(created.overlay)
      await rm(fixture.currentRoot, { force: true, recursive: true })
      const removed = await verifyOverlaySources(created.overlay)

      // Then
      expect(mutated).toEqual({
        error: { kind: "source_changed", source: "current" },
        ok: false,
      })
      expect(removed).toEqual({
        error: { kind: "root_identity_mismatch", source: "current" },
        ok: false,
      })
    } finally {
      await removeFixture(fixture, created.overlay)
    }
  })

  test("unchanged_sources_verify_successfully", async () => {
    // Given
    const fixture = await createFixture()
    await addLabel(fixture.originalRoot, "shared.lafx", "original")
    await addLabel(fixture.originalRoot, "kept.lafx", "kept")
    await addLabel(fixture.currentRoot, "shared.lafx", "current")
    const created = await createOverlay(fixture)
    expect(created.ok).toBe(true)
    if (!created.ok) {
      await removeFixture(fixture)
      return
    }

    try {
      // When
      const verification = await verifyOverlaySources(created.overlay)

      // Then
      expect(verification).toEqual({ ok: true })
    } finally {
      await removeFixture(fixture, created.overlay)
    }
  })

  test("unsafe_source_symlink_is_rejected", async () => {
    // Given
    const fixture = await createFixture()
    const outside = join(fixture.root, "outside.lafx")
    await writeFile(outside, "outside")
    await symlink(outside, join(fixture.originalRoot, "linked.lafx"))

    try {
      // When
      const result = await createOriginalOnlyOverlay(fixture)

      // Then
      expect(result).toEqual({
        error: {
          cause: { kind: "unsafe_symbolic_link", relativePath: "linked.lafx" },
          kind: "source_scan_failed",
          source: "original",
        },
        ok: false,
      })
      expect(await readdir(fixture.stagingParent)).toEqual([])
    } finally {
      await removeFixture(fixture)
    }
  })

  test("manifest_order_is_deterministic", async () => {
    // Given
    const fixture = await createFixture()
    await addLabel(fixture.originalRoot, "z.lafx", "z")
    await addLabel(fixture.originalRoot, "a.lafx", "a")
    await addLabel(fixture.originalRoot, "m.lafx", "m")
    let overlay: LabelSourceOverlay | undefined

    try {
      // When
      const result = await createOriginalOnlyOverlay(fixture)

      // Then
      expect(result.ok).toBe(true)
      if (!result.ok) return
      overlay = result.overlay
      expect(overlay.manifest.files.map((file) => file.relativePath)).toEqual([
        "a.lafx",
        "m.lafx",
        "z.lafx",
      ])
    } finally {
      await removeFixture(fixture, overlay)
    }
  })

  test("cleanup_is_idempotent_and_removes_only_created_staging_directory", async () => {
    // Given
    const fixture = await createFixture()
    await addLabel(fixture.originalRoot, "known.lafx", "known")
    const sibling = join(fixture.stagingParent, "keep.txt")
    await writeFile(sibling, "keep")
    const created = await createOriginalOnlyOverlay(fixture)
    expect(created.ok).toBe(true)
    if (!created.ok) {
      await removeFixture(fixture)
      return
    }

    try {
      // When
      await created.overlay.cleanup()
      await created.overlay.cleanup()

      // Then
      expect(await readFile(sibling, "utf8")).toBe("keep")
      expect(await readdir(fixture.stagingParent)).toEqual(["keep.txt"])
      await expect(lstat(created.overlay.stagingRootPath)).rejects.toMatchObject({ code: "ENOENT" })
    } finally {
      await removeFixture(fixture)
    }
  })

  test("overlay_creation_preserves_original_and_current_bytes", async () => {
    // Given
    const fixture = await createFixture()
    await addLabel(fixture.originalRoot, "known.lafx", "original")
    await addLabel(fixture.currentRoot, "known.lafx", "current")
    const originalBefore = await readFile(join(fixture.originalRoot, "known.lafx"))
    const currentBefore = await readFile(join(fixture.currentRoot, "known.lafx"))
    let overlay: LabelSourceOverlay | undefined

    try {
      // When
      const result = await createOverlay(fixture)

      // Then
      expect(result.ok).toBe(true)
      if (!result.ok) return
      overlay = result.overlay
      expect(await readFile(join(fixture.originalRoot, "known.lafx"))).toEqual(originalBefore)
      expect(await readFile(join(fixture.currentRoot, "known.lafx"))).toEqual(currentBefore)
      expect(overlay.manifest.rootIdentities).toEqual({
        current: await rootIdentity(fixture.currentRoot),
        original: await rootIdentity(fixture.originalRoot),
      })
      expect(overlay.manifest.sourceSnapshots.original.labels).toHaveLength(1)
      expect(overlay.manifest.sourceSnapshots.current?.labels).toHaveLength(1)
    } finally {
      await removeFixture(fixture, overlay)
    }
  })
})
