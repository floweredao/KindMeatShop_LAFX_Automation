// @vitest-environment node

import { randomUUID } from "node:crypto"
import { mkdir, readFile, realpath, stat, utimes, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { afterEach, describe, expect, test } from "vitest"
import type { RoutedHistoryGateway } from "../../../src/history-provider-routing.ts"
import { makeEditableLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import { createSessionFixture, removeSessionFixture } from "../../../tests/session-test-support.ts"
import { createAppStateStore } from "../electron/app-state-store.ts"
import type { DesktopSettings } from "../electron/contracts.ts"
import { createDesktopHandlers } from "../electron/desktop-handlers.ts"
import { listDesktopLabelFiles } from "../electron/label-list-adapter.ts"
import { openProvenanceLedger, type ProvenanceLedger } from "../electron/provenance-ledger.ts"
import { workspaceIdFor } from "../electron/provenance-validation-observations.ts"
import { writeDesktopSettings } from "../electron/settings-store.ts"

const domesticPath = "소고기/한우등심500g.lafx"
const importedPath = "돼지고기/수입삼겹살500g.lafx"
const unlistedPath = "돼지고기/가브리살500g.lafx"
const domesticHistory = "002123456789"
const importedHistory = "951089200145"

type Fixture = Awaited<ReturnType<typeof createFixture>>
let fixture: Fixture | null = null

afterEach(async () => {
  await fixture?.cleanup()
  fixture = null
})

async function createFixture() {
  const session = await createSessionFixture(
    [
      ["소고기", "한우등심", "국내산", domesticHistory],
      ["수입 돼지고기", "수입삼겹살", "독일", importedHistory],
    ],
    [domesticPath, importedPath, unlistedPath],
    importedHistory,
  )
  await writeFile(
    join(session.labelFolder, domesticPath),
    makeEditableLafxTestFixture(domesticHistory),
  )
  const userData = join(session.root, "user-data")
  await mkdir(userData, { recursive: true })
  await mkdir(join(session.root, "staging"), { recursive: true })
  const opened = await openProvenanceLedger({ databasePath: join(userData, "ledger.sqlite3") })
  if (opened.kind !== "ready") throw new Error(opened.kind)
  const ledger: ProvenanceLedger = opened.ledger
  const gateway: RoutedHistoryGateway = {
    checkConnections: async () => ({ ok: true }),
    lookupSlaughterPeriod: async () => ({
      ok: true,
      slaughterPeriod: { endDate: null, startDate: Temporal.PlainDate.from("2026-08-25") },
    }),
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
  const handlers = createDesktopHandlers({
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
    stagingParentPath: join(session.root, "staging"),
    validationDependencies: () => ({
      historyGateway: gateway,
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      sessionId: randomUUID(),
    }),
    workspaceMigration: null,
  })
  return {
    appStatePath,
    cleanup: async () => {
      ledger.close()
      await removeSessionFixture(session)
    },
    handlers,
    opens,
    session,
    store: () => createAppStateStore(appStatePath),
    workspaceId: workspaceIdFor(await realpath(session.labelFolder)),
  }
}

describe("label exception and ledger map handlers", () => {
  test("label_list_reports_each_label_modification_time", async () => {
    fixture = await createFixture()
    const old = new Date("2026-07-01T09:00:00.000Z")
    await utimes(join(fixture.session.labelFolder, importedPath), old, old)

    const listed = await listDesktopLabelFiles(fixture.session.labelFolder)

    if (listed.kind !== "loaded") throw new Error(listed.kind)
    expect(listed.labels?.find((label) => label.relativePath === importedPath)).toEqual({
      modifiedAt: old.toISOString(),
      relativePath: importedPath,
    })
    expect(listed.labels).toHaveLength(3)
  })

  test("keep_excluded_renews_only_an_existing_manual_exception", async () => {
    fixture = await createFixture()
    await fixture.handlers.saveExcludedLabels([importedPath])
    const before = (await fixture.store().read()).exclusions[0]?.registeredAt

    const snapshot = await fixture.handlers.saveLabelException({
      action: "keep_excluded",
      relativePath: importedPath,
    })

    const renewed =
      snapshot.workspace?.kind === "ready" ? snapshot.workspace.exclusions[0] : undefined
    expect(renewed?.relativePath).toBe(importedPath)
    expect(Date.parse(renewed?.registeredAt ?? "")).toBeGreaterThanOrEqual(Date.parse(before ?? ""))
    await expect(
      fixture.handlers.saveLabelException({ action: "keep_excluded", relativePath: domesticPath }),
    ).rejects.toThrow()
    await expect(
      fixture.handlers.saveLabelException({ action: "keep_excluded", relativePath: "../x.lafx" }),
    ).rejects.toThrow()
  })

  test("automatic_exception_release_is_no_longer_accepted", async () => {
    fixture = await createFixture()

    await expect(
      fixture.handlers.saveLabelException({ action: "release_auto", relativePath: importedPath }),
    ).rejects.toThrow()
    expect((await fixture.store().read()).exclusions).toEqual([])
  })

  test("state_saved_by_0_14_0_keeps_manual_exceptions_and_drops_automatic_releases", async () => {
    fixture = await createFixture()
    const registeredAt = "2026-10-01T00:00:00.000Z"
    await writeFile(
      fixture.appStatePath,
      JSON.stringify({
        autoExceptionReleases: [
          {
            modifiedAt: "2026-06-30T03:00:00.000Z",
            relativePath: domesticPath,
            releasedAt: "2026-10-29T03:00:00.000Z",
            workspaceId: fixture.workspaceId,
          },
        ],
        completionHistory: [],
        exclusions: [
          { registeredAt, relativePath: importedPath, workspaceId: fixture.workspaceId },
        ],
        mappings: [],
        productLinks: [],
        version: 1,
        workspaces: [],
      }),
    )

    const loaded = await fixture.handlers.snapshot()

    expect(loaded.workspace?.kind === "ready" && loaded.workspace.exclusions).toEqual([
      { registeredAt, relativePath: importedPath, workspaceId: fixture.workspaceId },
    ])
    expect(loaded.workspace).not.toHaveProperty("autoExceptionReleases")
    await fixture.handlers.saveExcludedLabels([importedPath, unlistedPath])
    const saved = JSON.parse(await readFile(fixture.appStatePath, "utf8"))
    expect(saved).not.toHaveProperty("autoExceptionReleases")
    expect(saved.exclusions.map((entry: { relativePath: string }) => entry.relativePath)).toEqual([
      importedPath,
      unlistedPath,
    ])
    expect(saved.exclusions[0].registeredAt).toBe(registeredAt)
  })

  test("an_excluded_label_is_left_byte_identical_and_reported_as_an_exception", async () => {
    fixture = await createFixture()
    const before = await readFile(join(fixture.session.labelFolder, importedPath))

    const result = await fixture.handlers.runValidation({
      excludedLabelPaths: [importedPath],
      listedLabelFolder: fixture.session.labelFolder,
      listedLabelPaths: [domesticPath, importedPath, unlistedPath],
      mode: "bulk",
    })

    if (result.kind !== "completed") throw new Error(result.kind)
    expect(result.excludedLabelPaths).toEqual([importedPath])
    expect(result.modifiedFiles).not.toContain(importedPath)
    expect(result.replacementList.map((notice) => notice.historyNumber)).not.toContain(
      importedHistory,
    )
    expect(await readFile(join(fixture.session.labelFolder, importedPath))).toEqual(before)
  })

  test("ledger_map_links_matching_products_and_lists_unmatched_labels", async () => {
    fixture = await createFixture()

    const map = await fixture.handlers.getLedgerLabelMap()

    if (map.kind !== "ready") throw new Error(map.kind)
    expect(
      map.products.find((product) => product.identity.productName === "수입삼겹살")?.relativePaths,
    ).toEqual([importedPath])
    expect(map.unlinkedLabels).toEqual([{ reason: "no_product", relativePath: unlistedPath }])
  })

  test("open_source_file_opens_only_configured_files_inside_the_label_folder", async () => {
    fixture = await createFixture()

    expect(await fixture.handlers.openSourceFile({ kind: "inventory" })).toEqual({
      kind: "opened",
      path: fixture.session.inventoryWorkbook,
    })
    expect(
      await fixture.handlers.openSourceFile({ kind: "label", relativePath: importedPath }),
    ).toMatchObject({ kind: "opened" })
    expect(
      await fixture.handlers.openSourceFile({ kind: "label", relativePath: "없는/라벨.lafx" }),
    ).toMatchObject({ kind: "unavailable" })
    await expect(
      fixture.handlers.openSourceFile({ kind: "label", relativePath: "../escape.lafx" }),
    ).rejects.toThrow()
    expect(fixture.opens).toEqual([
      fixture.session.inventoryWorkbook,
      join(fixture.session.labelFolder, importedPath),
    ])
    expect((await stat(fixture.opens[1] ?? "")).isFile()).toBe(true)
  })
})
