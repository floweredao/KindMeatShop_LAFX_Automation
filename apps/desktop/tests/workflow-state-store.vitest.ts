// @vitest-environment node

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, test } from "vitest"
import { createAppStateStore } from "../electron/app-state-store.ts"

const workspaceA = "a".repeat(32)
const workspaceB = "b".repeat(32)
const linkTarget = { category: "돼지고기", origin: "국내산", productName: "삼겹살" }

function completion(
  id: string,
  overrides: Partial<{
    readonly workspaceId: string
    readonly excludedLabelPaths: readonly string[]
    readonly correction: unknown
  }> = {},
) {
  return {
    archivedPath: null,
    completedAt: "2026-09-13T01:00:00.000Z",
    id,
    mode: "individual",
    result: {
      archivedCount: 0,
      editedCount: 1,
      failedFiles: [],
      historySources: [{ relativePath: "돼지고기/삼겹살500g.lafx", source: "adoption" }],
      modifiedFiles: ["돼지고기/삼겹살500g.lafx"],
      outputPath: "C:\\KindMeat\\Output\\이력번호(라벨지)_26.09.13",
      replacementList: [],
      ...(overrides.excludedLabelPaths === undefined
        ? {}
        : { excludedLabelPaths: overrides.excludedLabelPaths }),
      ...(overrides.correction === undefined ? {} : { correction: overrides.correction }),
    },
    ...(overrides.workspaceId === undefined ? {} : { workspaceId: overrides.workspaceId }),
  }
}

let root: string | undefined

afterEach(async () => {
  if (root !== undefined) {
    await rm(root, { force: true, recursive: true })
    root = undefined
  }
})

describe("workflow state store", () => {
  test("exclusions_persist_per_workspace_and_survive_reopen", async () => {
    root = await mkdtemp(join(tmpdir(), "kindmeat-workflow-state-"))
    const statePath = join(root, "app-state.json")
    const store = createAppStateStore(statePath)

    await store.replaceExclusions(workspaceA, ["돼지고기/갈비1kg.lafx", "소고기/한우사태400g.lafx"])
    await store.replaceExclusions(workspaceB, ["돼지고기/등심살(돈까스).lafx"])

    const reopened = createAppStateStore(statePath)
    const first = await reopened.listExclusions(workspaceA)
    expect(first.map((entry) => entry.relativePath)).toEqual([
      "돼지고기/갈비1kg.lafx",
      "소고기/한우사태400g.lafx",
    ])
    expect(first.every((entry) => entry.workspaceId === workspaceA)).toBe(true)
    expect(first.every((entry) => !Number.isNaN(Date.parse(entry.registeredAt)))).toBe(true)
    expect((await reopened.listExclusions(workspaceB)).map((entry) => entry.relativePath)).toEqual([
      "돼지고기/등심살(돈까스).lafx",
    ])

    const firstRegisteredAt = first[0]?.registeredAt
    await reopened.replaceExclusions(workspaceA, ["돼지고기/갈비1kg.lafx"])
    const narrowed = await reopened.listExclusions(workspaceA)
    expect(narrowed).toHaveLength(1)
    expect(narrowed[0]).toMatchObject({
      registeredAt: firstRegisteredAt,
      relativePath: "돼지고기/갈비1kg.lafx",
    })
    expect(await reopened.listExclusions(workspaceB)).toHaveLength(1)
  })

  test("exclusions_reject_unportable_paths_without_touching_the_file", async () => {
    root = await mkdtemp(join(tmpdir(), "kindmeat-workflow-state-"))
    const statePath = join(root, "app-state.json")
    const store = createAppStateStore(statePath)
    await store.replaceExclusions(workspaceA, ["돼지고기/갈비1kg.lafx"])
    const before = await readFile(statePath, "utf8")

    await expect(store.replaceExclusions(workspaceA, ["../갈비1kg.lafx"])).rejects.toThrow()
    await expect(store.replaceExclusions(workspaceA, ["C:\\갈비1kg.lafx"])).rejects.toThrow()
    await expect(
      store.replaceExclusions(workspaceA, ["돼지고기/갈비1kg.lafx", "돼지고기/갈비1kg.lafx"]),
    ).rejects.toThrow()
    await expect(
      store.replaceExclusions("not-a-workspace", ["돼지고기/갈비1kg.lafx"]),
    ).rejects.toThrow()
    expect(await readFile(statePath, "utf8")).toBe(before)
  })

  test("product_links_are_scoped_by_workspace_and_store_identity_only", async () => {
    root = await mkdtemp(join(tmpdir(), "kindmeat-workflow-state-"))
    const statePath = join(root, "app-state.json")
    const store = createAppStateStore(statePath)
    const label = {
      partName: "통삼겹살500g(에어프라이용)(오스트리아)",
      relativePath: "돼지고기/냉장/통삼겹살500g(에어프라이용)(오스트리아).lafx",
      species: "pork" as const,
    }

    await store.upsertProductLink({ label, target: linkTarget, workspaceId: workspaceA })
    await store.upsertProductLink({
      label: { ...label, partName: "삼겹살" },
      target: { ...linkTarget, origin: "오스트리아산" },
      workspaceId: workspaceB,
    })

    const links = await createAppStateStore(statePath).listProductLinks(workspaceA)
    expect(links).toHaveLength(1)
    expect(links[0]).toMatchObject({ label, target: linkTarget, workspaceId: workspaceA })
    expect(typeof links[0]?.linkedAt).toBe("string")
    const stored = await readFile(statePath, "utf8")
    expect(stored).not.toContain("historyNumber")
    expect(stored).not.toContain("sourceRow")

    await store.upsertProductLink({
      label,
      target: { ...linkTarget, origin: "오스트리아산" },
      workspaceId: workspaceA,
    })
    const replaced = await store.listProductLinks(workspaceA)
    expect(replaced).toHaveLength(1)
    expect(replaced[0]?.target.origin).toBe("오스트리아산")
    expect(await store.listProductLinks(workspaceB)).toHaveLength(1)

    await store.removeProductLink(workspaceA, label.relativePath)
    expect(await store.listProductLinks(workspaceA)).toEqual([])
    expect(await store.listProductLinks(workspaceB)).toHaveLength(1)
    const staleRowBinding = {
      label,
      target: { ...linkTarget, historyNumber: "123" },
      workspaceId: workspaceA,
    }
    await expect(store.upsertProductLink(staleRowBinding)).rejects.toThrow()
  })

  test("legacy_unscoped_mappings_stay_readable_and_can_be_removed_explicitly", async () => {
    root = await mkdtemp(join(tmpdir(), "kindmeat-workflow-state-"))
    const statePath = join(root, "app-state.json")
    const legacyMapping = {
      label: { partName: "수입 스지", species: "unknown" },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    }
    await writeFile(
      statePath,
      `${JSON.stringify({ completionHistory: [], mappings: [legacyMapping], version: 1 })}\n`,
      "utf8",
    )
    const store = createAppStateStore(statePath)

    const state = await store.read()
    expect(state.mappings).toEqual([legacyMapping])
    expect(state.exclusions).toEqual([])
    expect(state.productLinks).toEqual([])

    await store.removeLegacyMapping(legacyMapping.label)
    expect((await store.read()).mappings).toEqual([])
  })

  test("completion_entries_record_workspace_exclusions_and_verified_correction_outcomes", async () => {
    root = await mkdtemp(join(tmpdir(), "kindmeat-workflow-state-"))
    const statePath = join(root, "app-state.json")
    const store = createAppStateStore(statePath)
    const correction = {
      appliedHistoryNumber: "002123456789",
      relativePath: "돼지고기/삼겹살500g.lafx",
      requestedHistoryNumber: "002123456789",
      status: "applied",
    }

    await store.appendCompletion(completion("11111111-1111-4111-8111-111111111111"))
    await store.appendCompletion(
      completion("22222222-2222-4222-8222-222222222222", {
        correction,
        excludedLabelPaths: ["소고기/한우사태400g.lafx"],
        workspaceId: workspaceA,
      }),
    )
    await store.appendCompletion(
      completion("33333333-3333-4333-8333-333333333333", { workspaceId: workspaceB }),
    )

    const state = await store.read()
    expect(state.completionHistory[1]).toMatchObject({
      result: { correction, excludedLabelPaths: ["소고기/한우사태400g.lafx"] },
      workspaceId: workspaceA,
    })
    expect(state.completionHistory[2]?.workspaceId).toBeUndefined()
    expect(state.completionHistory[0]?.workspaceId).toBe(workspaceB)
    await expect(
      store.appendCompletion(
        completion("44444444-4444-4444-8444-444444444444", {
          correction: { ...correction, status: "guessed" },
        }),
      ),
    ).rejects.toThrow()
  })
})
