// @vitest-environment node

import { randomUUID } from "node:crypto"
import {
  access,
  copyFile,
  cp,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Temporal } from "@js-temporal/polyfill"
import { expect, test } from "vitest"
import { editLafxCopy } from "../../../src/lafx-copy-editor.ts"
import { createAppStateStore } from "../electron/app-state-store.ts"
import { createDesktopHandlers } from "../electron/desktop-handlers.ts"
import {
  listManagedBackups,
  managedScan,
  prepareManagedBackup,
  pruneManagedBackups,
  restoreManagedBackup,
} from "../electron/managed-label-backups.ts"
import { openManagedLabelStore } from "../electron/managed-label-store.ts"
import { acceptDesktopHistoryReviews } from "../electron/provenance-validation-desktop.ts"
import { writeDesktopSettings } from "../electron/settings-store.ts"
import {
  domesticPath,
  importedHistory,
  importedPath,
  novelImportedHistory,
  selectionFixture,
} from "./provenance-selection-support.ts"

async function managedFixture() {
  const fixture = await selectionFixture()
  const settingsPath = join(fixture.fixture.root, "settings.json")
  const appStatePath = join(fixture.fixture.root, "app-state.json")
  const dataRoot = join(fixture.fixture.root, "managed")
  await writeDesktopSettings(settingsPath, fixture.settings)
  const gate = { running: false }
  const handlers = createDesktopHandlers({
    settingsPath,
    appStatePath,
    managedDataDirectory: dataRoot,
    gate,
    ledger: fixture.ledger,
    ledgerRecoveryReason: () => null,
    openPath: async () => "",
    platform: process.platform,
    runPowerShell: async () => false,
    stagingParentPath: fixture.input().stagingParentPath,
    workspaceMigration: null,
    validationDependencies: () => ({
      historyGateway: fixture.gateway,
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      sessionId: randomUUID(),
    }),
  })
  return {
    ...fixture,
    appStatePath,
    dataRoot,
    handlers,
    settingsPath,
    gate,
    openStore: () =>
      openManagedLabelStore({
        activeRoot: fixture.settings.labelFolder,
        appStatePath,
        dataRoot,
        ledger: fixture.ledger(),
      }),
  }
}

test("handler restore backs up complete membership and restores only selected label authority and settings", async () => {
  // Given
  const fixture = await managedFixture()
  fixture.allowImport()
  try {
    await fixture.handlers.saveExcludedLabels([importedPath])
    await fixture.handlers.saveProductLink({
      label: { relativePath: domesticPath, partName: "한우등심", species: "beef" },
      target: { category: "소고기", productName: "한우등심", origin: "국내산" },
    })
    const originalLinks = await createAppStateStore(fixture.appStatePath).listProductLinks(
      fixture.workspaceId,
    )
    const first = await fixture.handlers.runValidation(fixture.individual())
    expect(first.kind, JSON.stringify(first)).toBe("completed")
    const original = await readFile(join((await fixture.openStore()).templateRoot, domesticPath))
    await fixture.handlers.saveExcludedLabels([])
    await fixture.handlers.removeProductLink(domesticPath)
    await fixture.handlers.saveProductLink({
      label: { relativePath: importedPath, partName: "수입삼겹살", species: "pork" },
      target: { category: "수입 돼지고기", productName: "수입삼겹살", origin: "독일" },
    })
    expect((await fixture.handlers.runValidation(fixture.individual(importedPath))).kind).toBe(
      "completed",
    )
    const importedBytes = await readFile(join(fixture.settings.labelFolder, importedPath))
    const importedAuthority = fixture.knowledge(importedPath)
    const listing = await fixture.handlers.listLabelBackups()
    if (listing.kind !== "ready") throw new Error(JSON.stringify(listing))
    const backup = listing.backups.filter((item) => item.reason === "validation").at(-1)
    if (backup === undefined) throw new Error("Missing first validation backup")
    expect(new Set(backup.relativePaths)).toEqual(new Set([domesticPath, importedPath]))

    // When
    const result = await fixture.handlers.restoreLabelBackup({
      backupId: backup.backupId,
      expectedAuthorityRevision: listing.authorityRevision,
      scope: { kind: "label", relativePath: domesticPath },
    })

    // Then
    expect(result, JSON.stringify(result)).toMatchObject({
      kind: "restored",
      restoredRelativePaths: [domesticPath],
    })
    expect(await readFile(join(fixture.settings.labelFolder, domesticPath))).toEqual(original)
    expect(await readFile(join(fixture.settings.labelFolder, importedPath))).toEqual(importedBytes)
    expect(fixture.knowledge(importedPath)).toEqual(importedAuthority)
    expect(fixture.knowledge(domesticPath).latest).toBeNull()
    expect(
      await createAppStateStore(fixture.appStatePath).listProductLinks(fixture.workspaceId),
    ).toEqual(expect.arrayContaining([...originalLinks]))
    expect(
      (await createAppStateStore(fixture.appStatePath).listProductLinks(fixture.workspaceId)).some(
        (link) => link.label.relativePath === importedPath,
      ),
    ).toBe(true)
    expect(
      await createAppStateStore(fixture.appStatePath).listExclusions(fixture.workspaceId),
    ).toEqual([])
    const after = await fixture.handlers.listLabelBackups()
    expect(after.kind === "ready" && after.backups[0]?.reason).toBe("restore")
    await fixture.reopen()
    expect(fixture.knowledge(domesticPath).latest).toBeNull()
    expect(fixture.knowledge(importedPath)).toEqual(importedAuthority)
  } finally {
    await fixture.cleanup()
  }
})

test("managed validation reports each progress stage in order with label counts", async () => {
  // Given
  const fixture = await managedFixture()
  fixture.allowImport()
  const progress: unknown[] = []
  try {
    await fixture.handlers.saveProductLink({
      label: { relativePath: domesticPath, partName: "한우등심", species: "beef" },
      target: { category: "소고기", productName: "한우등심", origin: "국내산" },
    })
    // When
    const result = await fixture.handlers.runValidation(fixture.individual(), (event) =>
      progress.push(event),
    )
    // Then
    expect(result.kind, JSON.stringify(result)).toBe("completed")
    expect(progress).toEqual([
      { completed: 0, stage: "preparing", total: 0 },
      { completed: 0, stage: "checking", total: 1 },
      { completed: 1, stage: "checking", total: 1 },
      { completed: 0, stage: "saving", total: 1 },
      { completed: 0, stage: "recording", total: 0 },
    ])
  } finally {
    await fixture.cleanup()
  }
})

test("persisted excluded labels are not overwritten by an unconfirmed individual request", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    await fixture.handlers.saveExcludedLabels([domesticPath])
    const before = await readFile(join(fixture.settings.labelFolder, domesticPath))
    // When
    const result = await fixture.handlers.runValidation(fixture.individual())
    // Then
    expect(result).toMatchObject({ kind: "blocked", reason: "excluded_label_requires_override" })
    expect(await readFile(join(fixture.settings.labelFolder, domesticPath))).toEqual(before)
  } finally {
    await fixture.cleanup()
  }
})

test("readonly backup listing neither enrolls nor blocks a competing validation", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    const first = await fixture.handlers.listLabelBackups()
    expect(first).toMatchObject({ kind: "ready", backups: [] })
    expect(fixture.ledger().getWorkspace(fixture.workspaceId)).toBeNull()
    await expect(realpath(fixture.dataRoot)).rejects.toMatchObject({ code: "ENOENT" })
    // When: both start in the same turn, without a delay or UI-specific workaround.
    const listing = fixture.handlers.listLabelBackups()
    expect(fixture.gate.running).toBe(false)
    const validation = fixture.handlers.runValidation(fixture.individual())
    const [listed, validated] = await Promise.all([listing, validation])
    // Then
    expect(listed.kind).toBe("ready")
    expect(validated.kind, JSON.stringify(validated)).toBe("completed")
  } finally {
    await fixture.cleanup()
  }
})

test("stale backup listing cannot restore after configuration changes", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    await fixture.handlers.runValidation(fixture.individual())
    const listing = await fixture.handlers.listLabelBackups()
    if (listing.kind !== "ready" || listing.backups[0] === undefined)
      throw new Error("Missing backup")
    const bytes = await readFile(join(fixture.settings.labelFolder, domesticPath))
    await fixture.handlers.saveExcludedLabels([domesticPath])
    // When
    const result = await fixture.handlers.restoreLabelBackup({
      backupId: listing.backups[0].backupId,
      expectedAuthorityRevision: listing.authorityRevision,
      scope: { kind: "folder" },
    })
    // Then
    expect(result).toMatchObject({ kind: "blocked", reason: "stale_authority_revision" })
    expect(await readFile(join(fixture.settings.labelFolder, domesticPath))).toEqual(bytes)
  } finally {
    await fixture.cleanup()
  }
})

test("DB restore failure rolls back both bytes and scoped application state", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    await fixture.handlers.runValidation(fixture.individual())
    await fixture.handlers.saveExcludedLabels([domesticPath])
    const store = await fixture.openStore()
    const listing = await listManagedBackups(store)
    if (listing.kind !== "ready") throw new Error(JSON.stringify(listing))
    const backup = listing.backups.find((item) => item.reason === "validation")
    if (backup === undefined) throw new Error("Missing validation backup")
    const bytes = await readFile(join(store.activeRoot, domesticPath))
    const state = await createAppStateStore(fixture.appStatePath).read()
    const knowledge = fixture.knowledge(domesticPath)
    // When
    const result = await restoreManagedBackup(
      {
        ...store,
        ledger: {
          ...store.ledger,
          restoreLabelAuthority: () => {
            throw new Error("injected DB commit failure")
          },
        },
      },
      {
        backupId: backup.backupId,
        expectedAuthorityRevision: listing.authorityRevision,
        scope: { kind: "label", relativePath: domesticPath },
      },
    )
    // Then
    expect(result.kind).toBe("blocked")
    expect(await readFile(join(store.activeRoot, domesticPath))).toEqual(bytes)
    expect(await createAppStateStore(fixture.appStatePath).read()).toEqual(state)
    expect(fixture.knowledge(domesticPath)).toEqual(knowledge)
  } finally {
    await fixture.cleanup()
  }
})

test("a deleted label's settings still invalidate its backup authority revision", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    await fixture.handlers.runValidation(fixture.individual())
    await unlink(join(fixture.settings.labelFolder, domesticPath))
    const listing = await fixture.handlers.listLabelBackups()
    if (listing.kind !== "ready" || listing.backups[0] === undefined)
      throw new Error("Missing backup")
    await fixture.handlers.saveExcludedLabels([domesticPath])
    // When
    const result = await fixture.handlers.restoreLabelBackup({
      backupId: listing.backups[0].backupId,
      expectedAuthorityRevision: listing.authorityRevision,
      scope: { kind: "label", relativePath: domesticPath },
    })
    // Then
    expect(result).toMatchObject({ kind: "blocked", reason: "stale_authority_revision" })
    await expect(realpath(join(fixture.settings.labelFolder, domesticPath))).rejects.toMatchObject({
      code: "ENOENT",
    })
  } finally {
    await fixture.cleanup()
  }
})

test("handler restore recreates a deleted backed-up label without changing its neighbor", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    await fixture.handlers.runValidation(fixture.individual())
    const store = await fixture.openStore()
    const expected = await readFile(join(store.templateRoot, domesticPath))
    const neighbor = await readFile(join(store.activeRoot, importedPath))
    await unlink(join(store.activeRoot, domesticPath))
    const listing = await fixture.handlers.listLabelBackups()
    if (listing.kind !== "ready") throw new Error(JSON.stringify(listing))
    const backup = listing.backups.find((item) => item.reason === "validation")
    if (backup === undefined) throw new Error("Missing backup")
    // When
    const result = await fixture.handlers.restoreLabelBackup({
      backupId: backup.backupId,
      expectedAuthorityRevision: listing.authorityRevision,
      scope: { kind: "label", relativePath: domesticPath },
    })
    // Then
    expect(result, JSON.stringify(result)).toMatchObject({ kind: "restored" })
    expect(await readFile(join(store.activeRoot, domesticPath))).toEqual(expected)
    expect(await readFile(join(store.activeRoot, importedPath))).toEqual(neighbor)
    expect(fixture.knowledge(domesticPath).latest).toBeNull()
  } finally {
    await fixture.cleanup()
  }
})

test("backups remain discoverable when the active root is lost without recreating it", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    await fixture.handlers.runValidation(fixture.individual())
    await rename(fixture.settings.labelFolder, `${fixture.settings.labelFolder}-disconnected`)
    // When
    const listing = await fixture.handlers.listLabelBackups()
    // Then
    expect(listing.kind, JSON.stringify(listing)).toBe("ready")
    if (listing.kind !== "ready" || listing.backups[0] === undefined)
      throw new Error("Missing backups")
    expect(
      await fixture.handlers.restoreLabelBackup({
        backupId: listing.backups[0].backupId,
        expectedAuthorityRevision: listing.authorityRevision,
        scope: { kind: "folder" },
      }),
    ).toMatchObject({ kind: "blocked", reason: "active_root_unavailable" })
    await expect(realpath(fixture.settings.labelFolder)).rejects.toMatchObject({ code: "ENOENT" })
  } finally {
    await fixture.cleanup()
  }
})

test("a label folder replaced at the same path is re-bound and keeps its backups", async () => {
  // Given: staff replaced the label folder with a fresh copy at the same path after a managed run.
  const fixture = await managedFixture()
  try {
    expect((await fixture.handlers.runValidation(fixture.individual())).kind).toBe("completed")
    const activeRoot = fixture.settings.labelFolder
    const before = await readFile(join(activeRoot, importedPath))
    await cp(activeRoot, `${activeRoot}-copy`, { recursive: true })
    await rm(activeRoot, { recursive: true })
    await rename(`${activeRoot}-copy`, activeRoot)
    // When
    const listing = await fixture.handlers.listLabelBackups()
    const candidates = await fixture.handlers.listTemplateCandidates()
    const result = await fixture.handlers.runValidation(fixture.individual())
    // Then
    expect(listing.kind, JSON.stringify(listing)).toBe("ready")
    if (listing.kind !== "ready") throw new Error("Missing backups")
    expect(listing.backups.length).toBeGreaterThan(0)
    expect(candidates.kind, JSON.stringify(candidates)).toBe("ready")
    expect(result, JSON.stringify(result)).toMatchObject({ kind: "completed" })
    expect(await readFile(join(activeRoot, importedPath))).toEqual(before)
    const relisted = await fixture.handlers.listLabelBackups()
    if (relisted.kind !== "ready") throw new Error(JSON.stringify(relisted))
    expect(relisted.backups.length).toBeGreaterThan(listing.backups.length)
  } finally {
    await fixture.cleanup()
  }
})

test("staff can switch to another label folder and back without the run stopping", async () => {
  // Given: a managed run in the first folder, then staff picks a copy in another folder.
  const fixture = await managedFixture()
  try {
    expect((await fixture.handlers.runValidation(fixture.individual())).kind).toBe("completed")
    const firstRoot = fixture.settings.labelFolder
    const secondRoot = `${firstRoot}-other`
    await cp(firstRoot, secondRoot, { recursive: true })
    const bulkIn = (root: string) => ({
      mode: "bulk" as const,
      listedLabelFolder: root,
      listedLabelPaths: [domesticPath, importedPath],
      excludedLabelPaths: [],
    })
    // When
    await writeDesktopSettings(fixture.settingsPath, {
      ...fixture.settings,
      labelFolder: secondRoot,
    })
    const second = await fixture.handlers.runValidation(bulkIn(secondRoot))
    await writeDesktopSettings(fixture.settingsPath, fixture.settings)
    const back = await fixture.handlers.runValidation(bulkIn(firstRoot))
    // Then
    expect(second, JSON.stringify(second)).toMatchObject({ kind: "completed" })
    expect(back, JSON.stringify(back)).toMatchObject({ kind: "completed" })
  } finally {
    await fixture.cleanup()
  }
})

test.each(["label", "folder"] as const)(
  "restores a deleted label subfolder in %s scope and remains usable after reopening",
  async (kind) => {
    // Given
    const fixture = await managedFixture()
    try {
      await fixture.handlers.runValidation(fixture.individual())
      const store = await fixture.openStore()
      const expected = await readFile(join(store.templateRoot, domesticPath))
      const neighbor = await readFile(join(store.activeRoot, importedPath))
      await rm(dirname(join(store.activeRoot, domesticPath)), { recursive: true })
      const listing = await fixture.handlers.listLabelBackups()
      if (listing.kind !== "ready") throw new Error(JSON.stringify(listing))
      const backup = listing.backups.find((item) => item.reason === "validation")
      if (backup === undefined) throw new Error("Missing backup")

      // When
      const result = await fixture.handlers.restoreLabelBackup({
        backupId: backup.backupId,
        expectedAuthorityRevision: listing.authorityRevision,
        scope: kind === "label" ? { kind, relativePath: domesticPath } : { kind },
      })
      await fixture.reopen()

      // Then
      expect(result, JSON.stringify(result)).toMatchObject({ kind: "restored" })
      const reopened = await fixture.openStore()
      expect(await readFile(join(reopened.activeRoot, domesticPath))).toEqual(expected)
      expect(await readFile(join(reopened.activeRoot, importedPath))).toEqual(neighbor)
      expect(
        fixture
          .ledger()
          .getManagedOperations(fixture.workspaceId)
          .every((op) => op.resolved),
      ).toBe(true)
    } finally {
      await fixture.cleanup()
    }
  },
)

test("legacy migration preserves latest working bytes and scoped DB history", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    const legacy = await fixture.run(fixture.individual())
    expect(legacy.kind).toBe("completed")
    const workspace = fixture.ledger().getWorkspace(fixture.workspaceId)
    if (workspace === null) throw new Error("Missing legacy workspace")
    const latest = await readFile(join(workspace.currentRoot, domesticPath))
    const knowledge = fixture.knowledge(domesticPath)
    // When
    const result = await fixture.handlers.runValidation(fixture.bulk([domesticPath, importedPath]))
    // Then
    expect(result, JSON.stringify(result)).toMatchObject({
      kind: "completed",
      outputPath: null,
      readyFiles: [],
      editedCount: 0,
    })
    expect(await readFile(join(fixture.settings.labelFolder, domesticPath))).toEqual(latest)
    expect(fixture.knowledge(domesticPath)).toEqual(knowledge)
    expect(fixture.ledger().getWorkspace(fixture.workspaceId)?.currentRoot).toBe(
      await realpath(fixture.settings.labelFolder),
    )
  } finally {
    await fixture.cleanup()
  }
})

test("legacy migration continues after staff add and remove labels in the active folder", async () => {
  // Given: staff added one label and deleted another after the first legacy run.
  const fixture = await managedFixture()
  try {
    expect((await fixture.run(fixture.individual())).kind).toBe("completed")
    const activeRoot = fixture.settings.labelFolder
    const addedPath = "소고기/한우안심500g.lafx"
    await copyFile(join(activeRoot, domesticPath), join(activeRoot, addedPath))
    await rm(join(activeRoot, importedPath))
    // When
    const result = await fixture.handlers.runValidation({
      mode: "bulk",
      listedLabelFolder: activeRoot,
      listedLabelPaths: [domesticPath, addedPath],
      excludedLabelPaths: [],
    })
    // Then
    expect(result, JSON.stringify(result)).toMatchObject({ kind: "completed" })
    if (result.kind !== "completed") throw new Error("Validation did not complete")
    // An added label becomes its own baseline and is patched like the others.
    expect(result.failedFiles.map((file) => file.relativePath)).not.toContain(addedPath)
    expect(result.modifiedFiles).toContain(addedPath)
    await expect(access(join(activeRoot, importedPath))).rejects.toThrow()
    await expect(access(join(activeRoot, addedPath))).resolves.toBeUndefined()
  } finally {
    await fixture.cleanup()
  }
})

test("restoring first-enrollment backup keeps immutable audit anchors for the next validation", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    await fixture.handlers.runValidation(fixture.individual())
    const listing = await fixture.handlers.listLabelBackups()
    if (listing.kind !== "ready") throw new Error(JSON.stringify(listing))
    const migration = listing.backups.find((item) => item.reason === "migration")
    if (migration === undefined) throw new Error("Missing enrollment backup")
    expect(
      (
        await fixture.handlers.restoreLabelBackup({
          backupId: migration.backupId,
          expectedAuthorityRevision: listing.authorityRevision,
          scope: { kind: "folder" },
        })
      ).kind,
    ).toBe("restored")
    // When
    const result = await fixture.handlers.runValidation(fixture.individual())
    // Then
    expect(result.kind, JSON.stringify(result)).toBe("completed")
    expect(fixture.knowledge(domesticPath).latest?.historyNumber).toBe("002123456789")
  } finally {
    await fixture.cleanup()
  }
})

for (const committed of [false, true]) {
  test(`restart resolves applied filesystem journal from DB ${committed ? "committed" : "pending"} fact`, async () => {
    // Given
    const fixture = await managedFixture()
    try {
      const store = await fixture.openStore()
      const original = await readFile(join(store.activeRoot, domesticPath))
      const edit = editLafxCopy(original, {
        historyNumber: "002123456789",
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        practicalExpiry: Temporal.PlainDate.from("2026-09-06"),
      })
      if (!edit.ok) throw new Error(edit.reason)
      const operationId = randomUUID()
      const authority = fixture
        .ledger()
        .captureLabelAuthority(fixture.workspaceId, [domesticPath, importedPath])
      fixture.ledger().beginRun({ id: operationId, workspaceId: fixture.workspaceId })
      const transaction = await prepareManagedBackup(store, {
        operationId,
        reason: "restore",
        labels: await managedScan(store.activeRoot),
        replacements: [{ relativePath: domesticPath, bytes: edit.bytes }],
      })
      expect((await transaction.apply()).ok).toBe(true)
      if (committed)
        fixture.ledger().restoreLabelAuthority({
          runId: operationId,
          snapshot: authority,
          relativePaths: [domesticPath],
        })
      await fixture.reopen()
      // When
      await fixture.openStore()
      // Then
      expect(await readFile(join(store.activeRoot, domesticPath))).toEqual(
        committed ? edit.bytes : original,
      )
      expect(
        fixture
          .ledger()
          .getManagedOperations(fixture.workspaceId)
          .find((operation) => operation.operationId === operationId)?.resolved,
      ).toBe(true)
    } finally {
      await fixture.cleanup()
    }
  })
}

test("unresolved third-state bytes survive recovery and remain unresolved evidence", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    const store = await fixture.openStore()
    const labels = await managedScan(store.activeRoot)
    const operationId = randomUUID()
    fixture.ledger().beginRun({ id: operationId, workspaceId: fixture.workspaceId })
    const before = await readFile(join(store.activeRoot, domesticPath))
    const transaction = await prepareManagedBackup(store, {
      operationId,
      reason: "restore",
      labels,
      replacements: [
        { relativePath: domesticPath, bytes: Buffer.concat([before, Buffer.from("after")]) },
      ],
    })
    expect((await transaction.apply()).ok).toBe(true)
    const third = Buffer.from("external-editor-third-state")
    await writeFile(join(store.activeRoot, domesticPath), third)
    await fixture.reopen()
    // When
    const result = await fixture.handlers.listLabelBackups()
    // Then
    expect(result.kind).toBe("ready")
    await expect(fixture.openStore()).rejects.toThrow("third-state")
    expect(await readFile(join(store.activeRoot, domesticPath))).toEqual(third)
    expect(
      fixture
        .ledger()
        .getManagedOperations(fixture.workspaceId)
        .find((operation) => operation.operationId === operationId)?.resolved,
    ).toBe(false)
  } finally {
    await fixture.cleanup()
  }
})

test("missing DB operation authority never trusts an orphan committed filesystem journal", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    const store = await fixture.openStore()
    const operation = fixture.ledger().getManagedOperations(fixture.workspaceId)[0]
    if (operation === undefined) throw new Error("Missing enrollment operation")
    const before = await readFile(join(store.activeRoot, domesticPath))
    const damaged = new DatabaseSync(fixture.ledger().runtimeFacts().databasePath)
    damaged
      .prepare("DELETE FROM managed_label_operations WHERE operation_id = ?")
      .run(operation.operationId)
    damaged.close()
    // When
    const result = await fixture.handlers.listLabelBackups()
    // Then
    expect(result.kind).toBe("ready")
    await expect(fixture.openStore()).rejects.toThrow("operation_authority_missing")
    expect(await readFile(join(store.activeRoot, domesticPath))).toEqual(before)
  } finally {
    await fixture.cleanup()
  }
})

test("configuration writes are blocked for the whole validation operation", async () => {
  // Given
  const fixture = await managedFixture()
  let entered: () => void = () => {
    throw new Error("Signal not initialized")
  }
  let release: () => void = () => {
    throw new Error("Signal not initialized")
  }
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const continued = new Promise<void>((resolve) => {
    release = resolve
  })
  fixture.beforeLookup(async () => {
    entered()
    await continued
  })
  try {
    const validation = fixture.handlers.runValidation(fixture.individual())
    await started
    // When
    await expect(fixture.handlers.saveExcludedLabels([domesticPath])).rejects.toThrow("operation")
    release()
    // Then
    expect((await validation).kind).toBe("completed")
    expect(
      await createAppStateStore(fixture.appStatePath).listExclusions(fixture.workspaceId),
    ).toEqual([])
  } finally {
    release()
    await fixture.cleanup()
  }
})

test("retention keeps thirty completed backups and never prunes unresolved evidence", async () => {
  // Given: completed operation records and real directories; filesystem publication is not this seam.
  const fixture = await managedFixture()
  try {
    const store = await fixture.openStore()
    const seed = fixture.ledger().getManagedOperations(fixture.workspaceId)[0]
    if (seed === undefined) throw new Error("Missing seed operation")
    const ids: string[] = []
    for (let index = 0; index < 31; index += 1) {
      const id = randomUUID()
      ids.push(id)
      fixture.ledger().beginRun({ id, workspaceId: fixture.workspaceId })
      fixture.ledger().commitRun(id)
      fixture.ledger().recordManagedOperation({
        ...seed,
        operationId: id,
        receipt: {
          ...seed.receipt,
          operationId: id,
          operationPath: join(store.storeRoot, "operations", id),
        },
      })
      fixture.ledger().resolveManagedOperation(id)
      await mkdir(join(store.storeRoot, "backups", id), { recursive: true })
      await mkdir(join(store.storeRoot, "operations", id), { recursive: true })
    }
    const pendingId = randomUUID()
    fixture.ledger().beginRun({ id: pendingId, workspaceId: fixture.workspaceId })
    fixture.ledger().recordManagedOperation({
      ...seed,
      operationId: pendingId,
      receipt: {
        ...seed.receipt,
        operationId: pendingId,
        operationPath: join(store.storeRoot, "operations", pendingId),
      },
    })
    const evidence = join(store.storeRoot, "operations", pendingId)
    await mkdir(evidence)
    await writeFile(join(evidence, "evidence"), "preserve")
    // When
    await pruneManagedBackups(store)
    // Then
    const operations = fixture.ledger().getManagedOperations(fixture.workspaceId)
    expect(operations.filter((item) => item.resolved && !item.retired)).toHaveLength(30)
    expect(operations.find((item) => item.operationId === pendingId)).toMatchObject({
      resolved: false,
      retired: false,
    })
    expect(await readFile(join(evidence, "evidence"), "utf8")).toBe("preserve")
    expect(operations.find((item) => item.operationId === seed.operationId)?.retired).toBe(true)
    expect(operations.find((item) => item.operationId === ids[0])?.retired).toBe(true)
  } finally {
    await fixture.cleanup()
  }
})

test("managed verified external history cannot be rewound by a legacy review token", async () => {
  // Given
  const fixture = await managedFixture()
  fixture.allowImport()
  try {
    expect((await fixture.handlers.runValidation(fixture.individual(importedPath))).kind).toBe(
      "completed",
    )
    const target = join(fixture.settings.labelFolder, importedPath)
    const edited = editLafxCopy(await readFile(target), {
      historyNumber: novelImportedHistory,
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2026-09-06"),
    })
    if (!edited.ok) throw new Error(edited.reason)
    await writeFile(target, edited.bytes)
    const published = await fixture.handlers.runValidation(fixture.individual(importedPath))
    expect(published.kind, JSON.stringify(published)).toBe("completed")
    const field = fixture.knowledge(importedPath).field
    if (field === null || field.productMappingKey === null)
      throw new Error("Missing managed authority")
    // When
    const accepted = await acceptDesktopHistoryReviews(fixture.input(), [
      {
        token: {
          workspaceId: fixture.workspaceId,
          relativePath: importedPath,
          candidateHistories: { current: novelImportedHistory, xlsx: importedHistory },
          currentContentSha256: field.contentSha256,
          productMappingKey: field.productMappingKey,
          reason: "novel_external_conflict",
        },
        choice: "xlsx",
      },
    ])
    // Then
    expect(accepted.kind).toBe("rejected")
    expect((await fixture.handlers.runValidation(fixture.individual(importedPath))).kind).toBe(
      "completed",
    )
    expect(fixture.knowledge(importedPath).adoption?.adoptedHistoryNumber).toBe(
      novelImportedHistory,
    )
  } finally {
    await fixture.cleanup()
  }
})

test("unavailable API preserves bytes and never reports old labels as ready output", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    const before = await readFile(join(fixture.settings.labelFolder, importedPath))
    // When
    const result = await fixture.handlers.runValidation(fixture.individual(importedPath))
    // Then
    expect(result).toMatchObject({ kind: "blocked", reason: "provider_unavailable" })
    expect(await readFile(join(fixture.settings.labelFolder, importedPath))).toEqual(before)
    expect(fixture.knowledge(importedPath).latest).toBeNull()
  } finally {
    await fixture.cleanup()
  }
})

test("per-label validation failure returns no output path or ready files", async () => {
  // Given
  const fixture = await managedFixture()
  try {
    fixture.periods.set("002123456789", "2026-09-02")
    const before = await readFile(join(fixture.settings.labelFolder, domesticPath))
    // When
    const result = await fixture.handlers.runValidation(fixture.individual())
    // Then
    expect(result, JSON.stringify(result)).toMatchObject({
      kind: "completed",
      editedCount: 0,
      readyFiles: [],
      outputPath: null,
      failedFiles: [{ relativePath: domesticPath, reason: "manufacturing_before_slaughter" }],
    })
    expect(await readFile(join(fixture.settings.labelFolder, domesticPath))).toEqual(before)
  } finally {
    await fixture.cleanup()
  }
})
