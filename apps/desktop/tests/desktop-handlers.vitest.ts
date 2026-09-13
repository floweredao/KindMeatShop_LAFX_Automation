// @vitest-environment node

import { randomUUID } from "node:crypto"
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { afterEach, describe, expect, test, vi } from "vitest"
import type { RoutedHistoryGateway } from "../../../src/history-provider-routing.ts"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import { makeEditableLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import { createSessionFixture, removeSessionFixture } from "../../../tests/session-test-support.ts"
import { createAppStateStore } from "../electron/app-state-store.ts"
import type {
  DesktopCompletedValidationResult,
  DesktopSettings,
  DesktopValidationRequest,
  DesktopValidationResult,
} from "../electron/contracts.ts"
import {
  createDesktopHandlers,
  type DesktopHandlerDependencies,
} from "../electron/desktop-handlers.ts"
import { openProvenanceLedger, type ProvenanceLedger } from "../electron/provenance-ledger.ts"
import { workspaceIdFor } from "../electron/provenance-validation-observations.ts"
import { writeDesktopSettings } from "../electron/settings-store.ts"
import type { DesktopValidationDependencies } from "../electron/validation-adapter.ts"

const domesticPath = "소고기/한우등심500g.lafx"
const importedPath = "돼지고기/수입삼겹살500g.lafx"
const domesticHistory = "002123456789"
const importedHistory = "951089200145"
const newerImportedHistory = "915047900063"
const olderImportedHistory = "912009700435"

type Fixture = Awaited<ReturnType<typeof createHandlerFixture>>
let fixture: Fixture | null = null

afterEach(async () => {
  if (fixture !== null) {
    await fixture.cleanup()
    fixture = null
  }
})

async function createHandlerFixture() {
  const session = await createSessionFixture(
    [
      ["소고기", "한우등심", "국내산", domesticHistory],
      ["수입 돼지고기", "수입삼겹살", "독일", importedHistory],
    ],
    [domesticPath, importedPath],
    importedHistory,
  )
  await writeFile(
    join(session.labelFolder, domesticPath),
    makeEditableLafxTestFixture(domesticHistory),
  )
  const userData = join(session.root, "user-data")
  const stagingParentPath = join(session.root, "staging")
  await mkdir(userData, { recursive: true })
  await mkdir(stagingParentPath, { recursive: true })
  const opened = await openProvenanceLedger({ databasePath: join(userData, "ledger.sqlite3") })
  if (opened.kind !== "ready") throw new Error(opened.kind)
  const ledger: ProvenanceLedger = opened.ledger
  const periods = new Map([
    [domesticHistory, "2026-08-25"],
    [importedHistory, "2026-08-20"],
    [newerImportedHistory, "2026-08-26"],
    [olderImportedHistory, "2026-08-10"],
  ])
  const gateway: RoutedHistoryGateway = {
    checkConnections: async () => ({ ok: true }),
    lookupSlaughterPeriod: async (number) => {
      const date = periods.get(String(number))
      return date === undefined
        ? { ok: false, error: { kind: "unknown_record" } }
        : { ok: true, slaughterPeriod: { startDate: Temporal.PlainDate.from(date), endDate: null } }
    },
  }
  const settings: DesktopSettings = {
    archiveDirectory: "",
    inventoryWorkbook: session.inventoryWorkbook,
    labelFolder: session.labelFolder,
    meatWatchSystemId: "",
    mtraceServiceKey: "synthetic",
    openAtLogin: false,
    outputDirectory: session.outputDirectory,
  }
  const settingsPath = join(userData, "settings.json")
  const appStatePath = join(userData, "app-state.json")
  await writeDesktopSettings(settingsPath, settings)
  const opens: string[] = []
  const dependencies: DesktopHandlerDependencies = {
    appStatePath,
    gate: { running: false },
    ledger: () => ledger,
    ledgerRecoveryReason: () => null,
    openPath: async (targetPath) => {
      opens.push(targetPath)
      return ""
    },
    platform: "darwin",
    runPowerShell: async () => false,
    settingsPath,
    stagingParentPath,
    validationDependencies: (): DesktopValidationDependencies => ({
      historyGateway: gateway,
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      sessionId: randomUUID(),
    }),
    workspaceMigration: null,
  }
  return {
    appStatePath,
    cleanup: async () => {
      ledger.close()
      await removeSessionFixture(session)
    },
    dependencies,
    handlers: (overrides: Partial<DesktopHandlerDependencies> = {}) =>
      createDesktopHandlers({ ...dependencies, ...overrides }),
    opens,
    session,
    settings,
    settingsPath,
    store: () => createAppStateStore(appStatePath),
    workspaceId: workspaceIdFor(await realpath(session.labelFolder)),
  }
}

function bulk(
  excludedLabelPaths: readonly string[],
  labelFolder: string,
): DesktopValidationRequest {
  return {
    excludedLabelPaths,
    listedLabelFolder: labelFolder,
    listedLabelPaths: [domesticPath, importedPath],
    mode: "bulk",
  }
}

function completed(result: DesktopValidationResult): DesktopCompletedValidationResult {
  if (result.kind !== "completed") throw new Error(`Expected completed, got ${result.kind}`)
  return result
}

describe("desktop workflow handlers", () => {
  test("the_operation_gate_is_acquired_before_settings_or_workspace_reads", async () => {
    fixture = await createHandlerFixture()
    const runValidation = vi.fn<NonNullable<DesktopHandlerDependencies["runValidation"]>>(
      async () => ({ kind: "blocked", reason: "captured", message: "captured" }),
    )
    const handlers = fixture.handlers({ runValidation })
    const request = bulk([], fixture.settings.labelFolder)
    const results = await Promise.all([
      handlers.runValidation(request),
      handlers.runValidation(request),
    ])
    expect(runValidation).toHaveBeenCalledOnce()
    expect(results).toContainEqual(
      expect.objectContaining({ kind: "blocked", reason: "validation_in_progress" }),
    )
    expect(fixture.dependencies.gate.running).toBe(false)
  })

  test("bulk_correction_is_one_label_and_cannot_rebind_a_stale_listed_folder", async () => {
    fixture = await createHandlerFixture()
    const runValidation = vi.fn<NonNullable<DesktopHandlerDependencies["runValidation"]>>(
      async () => ({ kind: "blocked", reason: "captured", message: "captured" }),
    )
    const handlers = fixture.handlers({ runValidation })
    const correction = { historyNumber: newerImportedHistory, relativePath: importedPath }
    const stale = await handlers.runValidation({
      ...bulk([], join(fixture.session.root, "previous-folder")),
      historyCorrection: correction,
    })
    expect(stale).toMatchObject({ kind: "blocked", reason: "label_folder_changed" })
    expect(runValidation).not.toHaveBeenCalled()
    await handlers.runValidation({
      ...bulk([], fixture.settings.labelFolder),
      historyCorrection: correction,
    })
    expect(runValidation.mock.calls[0]?.[1]).toEqual({
      mode: "individual",
      labelPath: join(fixture.settings.labelFolder, importedPath),
      historyCorrection: correction,
    })
  })

  test("snapshot_reports_the_current_workspace_with_scoped_exclusions_links_and_legacy_mappings", async () => {
    fixture = await createHandlerFixture()
    const store = fixture.store()
    const otherWorkspace = "f".repeat(32)
    await store.replaceExclusions(fixture.workspaceId, [importedPath])
    await store.replaceExclusions(otherWorkspace, [domesticPath])
    await store.upsertProductLink({
      label: { partName: "수입삼겹살", relativePath: importedPath, species: "pork" },
      target: { category: "수입 돼지고기", origin: "독일", productName: "수입삼겹살" },
      workspaceId: otherWorkspace,
    })
    await store.upsertMapping({
      label: { partName: "수입 스지", species: "unknown" },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    })

    const snapshot = await fixture.handlers().snapshot()

    expect(snapshot.workspace).toMatchObject({
      enrolled: false,
      kind: "ready",
      labelFolder: fixture.settings.labelFolder,
      migration: { available: false, previousWorkspace: null },
      productLinks: [],
      workspaceId: fixture.workspaceId,
    })
    if (snapshot.workspace?.kind !== "ready") throw new Error("Expected a ready workspace")
    expect(snapshot.workspace.exclusions.map((entry) => entry.relativePath)).toEqual([importedPath])
    expect(snapshot.workspace.legacyMappings).toEqual([
      {
        label: { partName: "수입 스지", species: "unknown" },
        target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
      },
    ])
  })

  test("snapshot_explains_an_unset_or_missing_label_folder_instead_of_guessing_a_workspace", async () => {
    fixture = await createHandlerFixture()
    await writeDesktopSettings(fixture.settingsPath, { ...fixture.settings, labelFolder: "" })
    expect((await fixture.handlers().snapshot()).workspace).toMatchObject({ kind: "unavailable" })

    await writeDesktopSettings(fixture.settingsPath, {
      ...fixture.settings,
      labelFolder: join(fixture.session.root, "missing-labels"),
    })
    const missing = (await fixture.handlers().snapshot()).workspace
    expect(missing?.kind).toBe("unavailable")
    if (missing?.kind === "unavailable") expect(missing.message).toContain("라벨 폴더")
  })

  test("saved_exclusions_persist_across_handler_restarts_and_stay_scoped_to_the_workspace", async () => {
    fixture = await createHandlerFixture()

    const saved = await fixture.handlers().saveExcludedLabels([importedPath])
    if (saved.workspace?.kind !== "ready") throw new Error("Expected a ready workspace")
    expect(saved.workspace.exclusions.map((entry) => entry.relativePath)).toEqual([importedPath])

    const restarted = await fixture.handlers().snapshot()
    if (restarted.workspace?.kind !== "ready") throw new Error("Expected a ready workspace")
    expect(restarted.workspace.exclusions.map((entry) => entry.relativePath)).toEqual([
      importedPath,
    ])

    await expect(fixture.handlers().saveExcludedLabels(["../escape.lafx"])).rejects.toThrow()

    const otherFolder = join(fixture.session.root, "other-labels")
    await mkdir(join(otherFolder, "돼지고기"), { recursive: true })
    await writeFile(join(otherFolder, importedPath), makeEditableLafxTestFixture(importedHistory))
    await writeDesktopSettings(fixture.settingsPath, {
      ...fixture.settings,
      labelFolder: otherFolder,
    })
    const other = (await fixture.handlers().snapshot()).workspace
    if (other?.kind !== "ready") throw new Error("Expected a ready workspace")
    expect(other.workspaceId).not.toBe(fixture.workspaceId)
    expect(other.exclusions).toEqual([])
  })

  test("bulk_runs_apply_persisted_exclusions_and_record_them_on_the_completion_entry", async () => {
    fixture = await createHandlerFixture()
    await fixture.handlers().saveExcludedLabels([importedPath])

    const result = completed(
      await fixture.handlers().runValidation(bulk([], fixture.settings.labelFolder)),
    )

    expect(result.modifiedFiles).toEqual([domesticPath])
    expect(result.excludedLabelPaths).toEqual([importedPath])
    expect(result.completionEntryId).toBeDefined()
    const state = await fixture.store().read()
    expect(state.completionHistory[0]).toMatchObject({
      mode: "bulk",
      result: { excludedLabelPaths: [importedPath], modifiedFiles: [domesticPath] },
      workspaceId: fixture.workspaceId,
    })
    expect(state.workspaces[0]).toMatchObject({
      labelFolder: fixture.settings.labelFolder,
      workspaceId: fixture.workspaceId,
    })
    expect(state.exclusions.map((entry) => entry.relativePath)).toEqual([importedPath])
  })

  test("correction_on_an_excluded_label_requires_a_one_run_override_and_keeps_the_exclusion", async () => {
    fixture = await createHandlerFixture()
    await fixture.handlers().saveExcludedLabels([importedPath])
    const request: DesktopValidationRequest = {
      historyCorrection: { historyNumber: newerImportedHistory, relativePath: importedPath },
      labelPath: join(fixture.settings.labelFolder, importedPath),
      mode: "individual",
    }

    const refused = await fixture.handlers().runValidation(request)
    expect(refused).toMatchObject({ kind: "blocked", reason: "excluded_label_requires_override" })
    if (refused.kind === "blocked") expect(refused.message).toContain("제외")

    const result = completed(
      await fixture.handlers().runValidation({ ...request, exclusionOverride: true }),
    )
    expect(result.modifiedFiles).toEqual([importedPath])
    expect(result.correction).toEqual({
      appliedHistoryNumber: newerImportedHistory,
      relativePath: importedPath,
      requestedHistoryNumber: newerImportedHistory,
      status: "applied",
    })
    const state = await fixture.store().read()
    expect(state.exclusions.map((entry) => entry.relativePath)).toEqual([importedPath])
    expect(state.completionHistory[0]?.result.correction?.status).toBe("applied")
  })

  test("correction_success_is_reported_only_when_the_requested_history_is_in_the_published_file", async () => {
    fixture = await createHandlerFixture()
    const correct = (historyNumber: string): DesktopValidationRequest => ({
      historyCorrection: { historyNumber, relativePath: importedPath },
      labelPath: join(fixture?.settings.labelFolder ?? "", importedPath),
      mode: "individual",
    })

    const applied = completed(await fixture.handlers().runValidation(correct(newerImportedHistory)))
    if (applied.outputPath === null) throw new Error("Expected a published output")
    const publishedBytes = await readFile(join(applied.outputPath, importedPath))
    expect(String(locateLafxHistoryNumber(publishedBytes))).toBe(newerImportedHistory)
    expect(applied.correction?.status).toBe("applied")

    const older = completed(await fixture.handlers().runValidation(correct(olderImportedHistory)))
    expect(older.correction).toEqual({
      appliedHistoryNumber: newerImportedHistory,
      relativePath: importedPath,
      requestedHistoryNumber: olderImportedHistory,
      status: "not_applied",
    })
    expect(older.modifiedFiles).toEqual([importedPath])
  })

  test("runs_never_seed_current_root_and_pass_only_explicit_links_of_the_active_workspace", async () => {
    fixture = await createHandlerFixture()
    const store = fixture.store()
    const otherWorkspace = "e".repeat(32)
    const ownOutput = join(fixture.session.root, "own-output")
    await mkdir(ownOutput)
    await store.appendCompletion({
      archivedPath: null,
      completedAt: "2026-09-12T00:00:00.000Z",
      id: "11111111-1111-4111-8111-111111111111",
      mode: "bulk",
      result: {
        archivedCount: 0,
        editedCount: 1,
        failedFiles: [],
        historySources: [],
        modifiedFiles: [domesticPath],
        outputPath: ownOutput,
        replacementList: [],
      },
      workspaceId: fixture.workspaceId,
    })
    await store.upsertProductLink({
      label: { partName: "수입삼겹살", relativePath: importedPath, species: "pork" },
      target: { category: "수입 돼지고기", origin: "독일", productName: "수입삼겹살" },
      workspaceId: fixture.workspaceId,
    })
    await store.upsertProductLink({
      label: { partName: "한우등심", relativePath: domesticPath, species: "beef" },
      target: { category: "소고기", origin: "국내산", productName: "한우등심" },
      workspaceId: otherWorkspace,
    })
    await store.upsertMapping({
      label: { partName: "수입 스지", species: "unknown" },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    })
    const runValidation = vi.fn(
      async (
        _settings: DesktopSettings,
        _request: DesktopValidationRequest,
        _dependencies?: DesktopValidationDependencies,
      ): Promise<DesktopValidationResult> => ({
        kind: "blocked",
        message: "captured",
        reason: "captured",
      }),
    )

    await fixture.handlers({ runValidation }).runValidation(bulk([], fixture.settings.labelFolder))

    expect(runValidation).toHaveBeenCalledOnce()
    const dependencies = runValidation.mock.calls[0]?.[2]
    expect(dependencies?.provenance?.currentRoot).toBeNull()
    expect(dependencies?.provenance?.ledger).toBe(fixture.dependencies.ledger())
    expect(dependencies?.excludedRelativePaths).toEqual([])
    expect(dependencies?.mappingBindings).toEqual([
      {
        label: { partName: "수입삼겹살", relativePath: importedPath, species: "pork" },
        mode: "explicit_product_link",
        target: { category: "수입 돼지고기", origin: "독일", productName: "수입삼겹살" },
        workspaceId: fixture.workspaceId,
      },
    ])
  })

  test("daily_publication_exclusions_combine_persisted_and_request_exclusions_minus_an_override", async () => {
    fixture = await createHandlerFixture()
    await fixture.handlers().saveExcludedLabels([importedPath])
    const runValidation = vi.fn<NonNullable<DesktopHandlerDependencies["runValidation"]>>(
      async (): Promise<DesktopValidationResult> => ({
        kind: "blocked",
        message: "captured",
        reason: "captured",
      }),
    )
    const handlers = fixture.handlers({ runValidation })

    await handlers.runValidation(bulk([domesticPath], fixture.settings.labelFolder))
    await handlers.runValidation({
      exclusionOverride: true,
      historyCorrection: { historyNumber: newerImportedHistory, relativePath: importedPath },
      labelPath: join(fixture.settings.labelFolder, importedPath),
      mode: "individual",
    })
    await handlers.runValidation({
      labelPath: join(fixture.settings.labelFolder, domesticPath),
      mode: "individual",
    })

    const bulkRequest = runValidation.mock.calls[0]?.[1]
    expect(bulkRequest?.mode === "bulk" ? bulkRequest.excludedLabelPaths : null).toEqual([
      domesticPath,
      importedPath,
    ])
    expect(runValidation.mock.calls[0]?.[2]?.excludedRelativePaths).toEqual([
      domesticPath,
      importedPath,
    ])
    expect(runValidation.mock.calls[1]?.[2]?.excludedRelativePaths).toEqual([])
    expect(runValidation.mock.calls[2]?.[2]?.excludedRelativePaths).toEqual([importedPath])
  })

  test("product_links_save_remove_and_legacy_mapping_removal_update_the_workspace_snapshot", async () => {
    fixture = await createHandlerFixture()
    await fixture.store().upsertMapping({
      label: { partName: "수입 스지", species: "unknown" },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    })
    const link = {
      label: { partName: "수입삼겹살", relativePath: importedPath, species: "pork" as const },
      target: { category: "수입 돼지고기", origin: "독일", productName: "수입삼겹살" },
    }

    const candidates = await fixture.handlers().getProductLinkCandidates(importedPath)
    expect(candidates.candidates).toEqual([link.target])
    expect(candidates.normalizedName).toBe("수입삼겹살")
    expect(candidates.candidateDetails?.[0]?.historyNumbers).toEqual([importedHistory])
    await expect(
      fixture.handlers().saveProductLink({
        ...link,
        target: { category: "소고기", productName: "한우등심", origin: "국내산" },
      }),
    ).rejects.toThrow()
    expect(await fixture.store().listProductLinks(fixture.workspaceId)).toEqual([])
    const saved = await fixture.handlers().saveProductLink(link)
    if (saved.workspace?.kind !== "ready") throw new Error("Expected a ready workspace")
    expect(saved.workspace.productLinks).toHaveLength(1)
    expect(saved.workspace.productLinks[0]).toMatchObject({
      ...link,
      workspaceId: fixture.workspaceId,
    })

    const removed = await fixture.handlers().removeProductLink(importedPath)
    if (removed.workspace?.kind !== "ready") throw new Error("Expected a ready workspace")
    expect(removed.workspace.productLinks).toEqual([])

    const cleared = await fixture
      .handlers()
      .removeLegacyMapping({ partName: "수입 스지", species: "unknown" })
    if (cleared.workspace?.kind !== "ready") throw new Error("Expected a ready workspace")
    expect(cleared.workspace.legacyMappings).toEqual([])
    await expect(fixture.handlers().saveProductLink({ ...link, extra: true })).rejects.toThrow()
  })

  test("open_output_folder_opens_a_completion_entry_folder_and_reports_missing_ones", async () => {
    fixture = await createHandlerFixture()
    const store = fixture.store()
    const outputPath = join(fixture.session.root, "output", "이력번호(라벨지)_26.09.13")
    await mkdir(join(outputPath, "돼지고기"), { recursive: true })
    const entry = (id: string, path: string | null) => ({
      archivedPath: null,
      completedAt: "2026-09-13T00:00:00.000Z",
      id,
      mode: "individual",
      result: {
        archivedCount: 0,
        editedCount: path === null ? 0 : 1,
        failedFiles: [],
        historySources: [],
        modifiedFiles: path === null ? [] : [importedPath],
        outputPath: path,
        replacementList: [],
      },
    })
    await store.appendCompletion(entry("11111111-1111-4111-8111-111111111111", outputPath))
    await store.appendCompletion(
      entry("22222222-2222-4222-8222-222222222222", join(fixture.session.root, "gone")),
    )
    await store.appendCompletion(entry("33333333-3333-4333-8333-333333333333", null))
    const handlers = fixture.handlers()

    expect(await handlers.openOutputFolder("11111111-1111-4111-8111-111111111111")).toEqual({
      kind: "opened",
      path: await realpath(outputPath),
    })
    expect(fixture.opens).toEqual([await realpath(outputPath)])
    const gone = await handlers.openOutputFolder("22222222-2222-4222-8222-222222222222")
    expect(gone.kind).toBe("unavailable")
    const none = await handlers.openOutputFolder("33333333-3333-4333-8333-333333333333")
    expect(none.kind).toBe("unavailable")
    if (none.kind === "unavailable") expect(none.message).toContain("출력 폴더")
    expect((await handlers.openOutputFolder("not-a-uuid")).kind).toBe("unavailable")
    expect(fixture.opens).toHaveLength(1)
  })

  test("workspace_migration_is_offered_only_when_a_helper_is_injected_and_delegates_to_it", async () => {
    fixture = await createHandlerFixture()
    const previousFolder = join(fixture.session.root, "previous-labels")
    await mkdir(previousFolder)
    const previousWorkspace = workspaceIdFor(await realpath(previousFolder))
    await fixture
      .store()
      .recordWorkspace({ labelFolder: previousFolder, workspaceId: previousWorkspace })
    await fixture.store().appendCompletion({
      archivedPath: null,
      completedAt: "2026-09-12T00:00:00.000Z",
      id: "22222222-2222-4222-8222-222222222222",
      mode: "bulk",
      result: {
        archivedCount: 0,
        editedCount: 0,
        failedFiles: [],
        historySources: [],
        modifiedFiles: [],
        outputPath: null,
        replacementList: [],
      },
      workspaceId: previousWorkspace,
    })

    const without = (await fixture.handlers().snapshot()).workspace
    if (without?.kind !== "ready") throw new Error("Expected a ready workspace")
    expect(without.migration).toEqual({
      available: false,
      previousWorkspace: expect.objectContaining({
        labelFolder: previousFolder,
        workspaceId: previousWorkspace,
      }),
    })
    expect(
      await fixture
        .handlers()
        .migrateWorkspace({ fromWorkspaceId: previousWorkspace, mode: "relocation" }),
    ).toMatchObject({ kind: "blocked", reason: "migration_unavailable" })

    const workspaceMigration = vi.fn(async () => ({
      currentRoot: join(fixture?.session.root ?? "", "migrated"),
      kind: "migrated" as const,
      preservedRelativePaths: [domesticPath],
      resetRelativePaths: [],
      workspaceId: previousWorkspace,
    }))
    const handlers = fixture.handlers({ workspaceMigration })
    const withHelper = (await handlers.snapshot()).workspace
    if (withHelper?.kind !== "ready") throw new Error("Expected a ready workspace")
    expect(withHelper.migration.available).toBe(true)
    const migrated = await handlers.migrateWorkspace({
      fromWorkspaceId: previousWorkspace,
      mode: "template_revision",
    })
    expect(migrated).toMatchObject({
      kind: "migrated",
      preservedRelativePaths: [domesticPath],
      workspaceId: previousWorkspace,
    })
    expect(workspaceMigration).toHaveBeenCalledWith({
      archiveDirectory: "",
      fromWorkspaceId: previousWorkspace,
      ledger: fixture.dependencies.ledger(),
      mode: "template_revision",
      outputDirectory: fixture.settings.outputDirectory,
      toLabelFolder: fixture.settings.labelFolder,
    })
    expect(
      await handlers.migrateWorkspace({ fromWorkspaceId: "nope", mode: "relocation" }),
    ).toMatchObject({ kind: "blocked", reason: "invalid_request" })
    const refused = fixture.handlers({
      workspaceMigration: async () => ({
        kind: "blocked" as const,
        reason: "incompatible_labels" as const,
        relativePaths: [importedPath],
      }),
    })
    expect(
      await refused.migrateWorkspace({ fromWorkspaceId: previousWorkspace, mode: "relocation" }),
    ).toMatchObject({
      kind: "blocked",
      reason: "incompatible_labels",
      relativePaths: [importedPath],
    })
  })
})
