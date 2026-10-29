import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, test } from "vitest"
import * as settingsStoreModule from "../electron/settings-store.ts"

type AppStateStore = {
  readonly appendCompletion: (entry: unknown) => Promise<unknown>
  readonly clearCompletionHistory: () => Promise<unknown>
  readonly read: () => Promise<{
    readonly completionHistory: readonly unknown[]
    readonly mappings: readonly unknown[]
    readonly version: 1
  }>
  readonly relocateCompletionOutputs: (
    moves: readonly { readonly fromPath: string; readonly toPath: string }[],
  ) => Promise<unknown>
  readonly upsertMapping: (binding: unknown) => Promise<unknown>
}

type AppStateStoreFactory = (path: string) => AppStateStore

function isFactory(value: unknown): value is AppStateStoreFactory {
  return typeof value === "function"
}

let root: string | undefined

afterEach(async () => {
  if (root !== undefined) {
    await rm(root, { force: true, recursive: true })
    root = undefined
  }
})

describe("app state store", () => {
  test("binding_store_persists_product_identity_without_history_number", async () => {
    const candidate = Reflect.get(settingsStoreModule, "createAppStateStore")
    expect(isFactory(candidate)).toBe(true)
    if (!isFactory(candidate)) return
    root = await mkdtemp(join(tmpdir(), "kindmeat-app-state-"))
    const path = join(root, "app-state.json")
    const store = candidate(path)

    await store.upsertMapping({
      label: { partName: "수입 스지", species: "unknown" },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    })

    expect(await store.read()).toEqual({
      autoExceptionReleases: [],
      completionHistory: [],
      exclusions: [],
      mappings: [
        {
          label: { partName: "수입 스지", species: "unknown" },
          target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
        },
      ],
      productLinks: [],
      version: 1,
      workspaces: [],
    })
    expect(await readFile(path, "utf8")).not.toContain("historyNumber")
  })

  test("binding_store_replaces_logically_equivalent_label_keys", async () => {
    const candidate = Reflect.get(settingsStoreModule, "createAppStateStore")
    expect(isFactory(candidate)).toBe(true)
    if (!isFactory(candidate)) return
    root = await mkdtemp(join(tmpdir(), "kindmeat-app-state-"))
    const store = candidate(join(root, "app-state.json"))

    await store.upsertMapping({
      label: { partName: "수입 스지", species: "unknown" },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    })
    await store.upsertMapping({
      label: { partName: "수입스지", species: "unknown" },
      target: { category: "수입 소고기", origin: "호주산", productName: "스지" },
    })

    expect((await store.read()).mappings).toEqual([
      {
        label: { partName: "수입스지", species: "unknown" },
        target: { category: "수입 소고기", origin: "호주산", productName: "스지" },
      },
    ])
  })

  test("completion_history_survives_restart_and_clear_preserves_mappings", async () => {
    const candidate = Reflect.get(settingsStoreModule, "createAppStateStore")
    expect(isFactory(candidate)).toBe(true)
    if (!isFactory(candidate)) return
    root = await mkdtemp(join(tmpdir(), "kindmeat-app-state-"))
    const path = join(root, "app-state.json")
    const store = candidate(path)
    const mapping = {
      label: { partName: "수입 스지", species: "unknown" },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    }
    const completion = {
      archivedPath: null,
      completedAt: "2026-08-28T12:00:00.000Z",
      id: "11111111-1111-4111-8111-111111111111",
      mode: "bulk",
      result: {
        archivedCount: 0,
        editedCount: 1,
        failedFiles: [],
        historySources: [{ relativePath: "수입 스지500g.lafx", source: "xlsx" }],
        modifiedFiles: ["수입 스지500g.lafx"],
        outputPath: "C:\\KindMeat\\Output\\labels",
        replacementList: [],
      },
    }

    await store.upsertMapping(mapping)
    await store.appendCompletion(completion)

    expect((await candidate(path).read()).completionHistory).toEqual([completion])
    await store.clearCompletionHistory()
    expect(await store.read()).toEqual({
      autoExceptionReleases: [],
      completionHistory: [],
      exclusions: [],
      mappings: [mapping],
      productLinks: [],
      version: 1,
      workspaces: [],
    })
  })

  test("archive_relocation_updates_only_existing_managed_output_paths", async () => {
    const candidate = Reflect.get(settingsStoreModule, "createAppStateStore")
    expect(isFactory(candidate)).toBe(true)
    if (!isFactory(candidate)) return
    root = await mkdtemp(join(tmpdir(), "kindmeat-app-state-"))
    const store = candidate(join(root, "app-state.json"))
    const oldPath = join(root, "output", "이력번호(라벨지)_26.08.28")
    const archivePath = join(root, "archive", "run-2")
    await mkdir(join(archivePath, "이력번호(라벨지)_26.08.28"), { recursive: true })
    await store.appendCompletion({
      archivedPath: null,
      completedAt: "2026-08-28T12:00:00.000Z",
      id: "11111111-1111-4111-8111-111111111111",
      mode: "bulk",
      result: {
        archivedCount: 0,
        editedCount: 1,
        failedFiles: [],
        historySources: [{ relativePath: "수입 스지500g.lafx", source: "xlsx" }],
        modifiedFiles: ["수입 스지500g.lafx"],
        outputPath: oldPath,
        replacementList: [],
      },
    })

    const relocated = (await store.relocateCompletionOutputs([
      {
        fromPath: oldPath,
        toPath: join(archivePath, "이력번호(라벨지)_26.08.28"),
      },
    ])) as Awaited<ReturnType<AppStateStore["read"]>>

    expect(relocated.completionHistory[0]).toMatchObject({
      archivedPath: archivePath,
      result: { outputPath: join(archivePath, "이력번호(라벨지)_26.08.28") },
    })
  })

  test("archive_relocation_never_rewrites_same_basename_from_another_output_root", async () => {
    const candidate = Reflect.get(settingsStoreModule, "createAppStateStore")
    expect(isFactory(candidate)).toBe(true)
    if (!isFactory(candidate)) return
    root = await mkdtemp(join(tmpdir(), "kindmeat-app-state-"))
    const store = candidate(join(root, "app-state.json"))
    const folderName = "이력번호(라벨지)_26.08.28"
    const firstPath = join(root, "first-output", folderName)
    const secondPath = join(root, "second-output", folderName)
    const destination = join(root, "archive", "run-2", folderName)
    await mkdir(destination, { recursive: true })
    for (const [id, outputPath] of [
      ["11111111-1111-4111-8111-111111111111", firstPath],
      ["22222222-2222-4222-8222-222222222222", secondPath],
    ] as const) {
      await store.appendCompletion({
        archivedPath: null,
        completedAt: "2026-08-28T12:00:00.000Z",
        id,
        mode: "bulk",
        result: {
          archivedCount: 0,
          editedCount: 1,
          failedFiles: [],
          historySources: [{ relativePath: "수입 스지500g.lafx", source: "xlsx" }],
          modifiedFiles: ["수입 스지500g.lafx"],
          outputPath,
          replacementList: [],
        },
      })
    }

    const relocated = (await store.relocateCompletionOutputs([
      { fromPath: firstPath, toPath: destination },
    ])) as Awaited<ReturnType<AppStateStore["read"]>>

    expect(relocated.completionHistory).toEqual([
      expect.objectContaining({ result: expect.objectContaining({ outputPath: secondPath }) }),
      expect.objectContaining({
        archivedPath: join(root, "archive", "run-2"),
        result: expect.objectContaining({ outputPath: destination }),
      }),
    ])
  })

  test("corrupt_state_is_reported_without_overwriting_the_file", async () => {
    const candidate = Reflect.get(settingsStoreModule, "createAppStateStore")
    expect(isFactory(candidate)).toBe(true)
    if (!isFactory(candidate)) return
    root = await mkdtemp(join(tmpdir(), "kindmeat-app-state-"))
    const path = join(root, "app-state.json")
    await writeFile(path, "{broken", "utf8")

    await expect(candidate(path).read()).rejects.toThrow()
    expect(await readFile(path, "utf8")).toBe("{broken")
  })
})
