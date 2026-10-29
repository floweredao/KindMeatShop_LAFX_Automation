// @vitest-environment node

import { createHash, randomUUID } from "node:crypto"
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import ExcelJS from "exceljs"
import { afterEach, describe, expect, test } from "vitest"
import type { RoutedHistoryGateway } from "../../../src/history-provider-routing.ts"
import type { HistoryNumber } from "../../../src/inventory-table.ts"
import { editLafxDates } from "../../../src/lafx-copy-editor.ts"
import { runValidationSession } from "../../../src/validation-session.ts"
import {
  makeDateEditableLafxTestFixture,
  makeEditableLafxTestFixture,
  makeEditableLafxWithProductTextFixture,
  makeHandEditedLafxFixture,
  makeLafxTestFixture,
} from "../../../tests/lafx-test-fixture.ts"
import {
  createSessionFixture,
  removeSessionFixture,
  type SessionFixture,
} from "../../../tests/session-test-support.ts"
import {
  createLedgerCloser,
  openProvenanceLedger,
  type ProvenanceLedger,
  provenanceBackupPath,
} from "../electron/provenance-ledger.ts"
import {
  acceptProvenanceReview,
  type ProvenanceReadySession,
  type ProvenanceValidationRequest,
  prepareProvenanceValidation,
} from "../electron/provenance-validation.ts"
import { withProvenanceRun } from "../electron/provenance-validation-desktop.ts"
import { classifyByteAudit } from "../electron/provenance-validation-observations.ts"

const embeddedHistoryNumber = "951089200145"
const xlsxHistoryNumber = "915047900063"
const externalHistoryNumber = "912009700435"
const thirdHistoryNumber = "112345678901"
const labelRelativePath = "돼지고기/수입삼겹살(구이용)500g.lafx"
const otherLabelRelativePath = "돼지고기/항정살500g.lafx"
const manufacturingDate = Temporal.PlainDate.from("2026-09-01")
const slaughterStart = manufacturingDate.subtract({ days: 3 })

let fixture: SessionFixture | undefined
let userData: string | undefined
let ledger: ProvenanceLedger | undefined

function routedGateway(): RoutedHistoryGateway {
  const dates = new Map([
    [embeddedHistoryNumber, slaughterStart.subtract({ days: 2 })],
    [xlsxHistoryNumber, slaughterStart],
    [externalHistoryNumber, slaughterStart.add({ days: 1 })],
    [thirdHistoryNumber, slaughterStart.add({ days: 2 })],
  ])
  return {
    checkConnections: async () => ({ ok: true }),
    lookupSlaughterPeriod: async (historyNumber: HistoryNumber) => {
      const startDate = dates.get(String(historyNumber))
      return startDate === undefined
        ? { ok: false, error: { kind: "unknown_record" } }
        : { ok: true, slaughterPeriod: { endDate: null, startDate } }
    },
  }
}

const unavailableGateway: RoutedHistoryGateway = {
  checkConnections: async () => ({
    failures: [{ provider: "meatwatch_import", reason: "network_failure" }],
    ok: false,
  }),
  lookupSlaughterPeriod: async () => ({ ok: false, error: { kind: "network_failure" } }),
}

async function setup(): Promise<SessionFixture> {
  fixture = await createSessionFixture(
    [["수입 돼지고기", "수입삼겹살", "독일", xlsxHistoryNumber]],
    [labelRelativePath],
    embeddedHistoryNumber,
  )
  userData = await mkdtemp(join(tmpdir(), "kindmeat-userdata-"))
  const opened = await openProvenanceLedger({
    databasePath: join(userData, "label-provenance.sqlite3"),
  })
  if (opened.kind !== "ready") throw new Error(`ledger ${opened.kind}`)
  ledger = opened.ledger
  return fixture
}

function activeFixture(): SessionFixture {
  if (fixture === undefined) throw new Error("fixture is not initialised")
  return fixture
}

function activeLedger(): ProvenanceLedger {
  if (ledger === undefined) throw new Error("ledger is not initialised")
  return ledger
}

function request(
  overrides: {
    readonly appCorrections?: ReadonlyMap<string, string>
    readonly currentRoot?: string | null
    readonly historyGateway?: RoutedHistoryGateway
  } = {},
): ProvenanceValidationRequest {
  const active = activeFixture()
  return {
    ledger: activeLedger(),
    roots: {
      currentRoot: overrides.currentRoot ?? null,
      originalRoot: active.labelFolder,
      outputRoot: active.outputDirectory,
      stagingParentPath: userData ?? "",
    },
    runId: randomUUID(),
    sources: {
      ...(overrides.appCorrections === undefined
        ? {}
        : { appCorrections: overrides.appCorrections }),
      historyGateway: overrides.historyGateway ?? routedGateway(),
      inventoryWorkbook: active.inventoryWorkbook,
      mappingBindings: [],
    },
  }
}

function originalLabelPath(): string {
  return join(activeFixture().labelFolder, ...labelRelativePath.split("/"))
}

/** Builds a separate current root; the original root is never written to here. */
async function currentRootWith(labels: Readonly<Record<string, Buffer>>): Promise<string> {
  const currentRoot = join(activeFixture().root, `current-${randomUUID()}`)
  for (const [relativePath, bytes] of Object.entries(labels)) {
    const target = join(currentRoot, ...relativePath.split("/"))
    await mkdir(join(target, ".."), { recursive: true })
    await writeFile(target, bytes)
  }
  return currentRoot
}

async function rewriteInventory(historyNumber: string): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("이력번호")
  sheet.addRow(["품목", "상품명", "원산지", "이력번호"])
  sheet.addRow(["수입 돼지고기", "수입삼겹살", "독일", historyNumber])
  await workbook.xlsx.writeFile(activeFixture().inventoryWorkbook)
}

async function sha256Of(path: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex")
}

async function stagingEntries(): Promise<readonly string[]> {
  const entries = await readdir(userData ?? "")
  return entries.filter((entry) => entry.startsWith(".label-overlay-"))
}

async function publishPrepared(
  prepared: ProvenanceReadySession,
  sessionId: string,
): Promise<string> {
  const active = activeFixture()
  const session = await runValidationSession(
    {
      inventoryWorkbook: active.inventoryWorkbook,
      labelFolder: prepared.labelFolder,
      manufacturingDate,
      outputDirectory: active.outputDirectory,
      sessionId,
    },
    {
      effectiveHistories: prepared.effectiveHistories,
      historyGateway: prepared.historyGateway,
      observeOutputPhase: prepared.observeOutputPhase,
      verifyExternalSources: prepared.verifyExternalSources,
    },
  )
  if (!session.ok) throw new Error(JSON.stringify(session.error))
  const currentPath = session.output?.currentPath
  if (currentPath === null || currentPath === undefined) throw new Error("Missing output path")
  return currentPath
}

afterEach(async () => {
  ledger?.close()
  ledger = undefined
  if (fixture !== undefined) {
    await removeSessionFixture(fixture)
    fixture = undefined
  }
  if (userData !== undefined) {
    await rm(userData, { force: true, recursive: true })
    userData = undefined
  }
})

describe("provenance validation coordinator", () => {
  test("classifies_app_generated_date_only_output_as_editable_without_a_history_field", () => {
    // Given
    const original = makeDateEditableLafxTestFixture()
    const edited = editLafxDates(original, {
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2026-09-07"),
    })
    if (!edited.ok) throw new Error(edited.reason)

    // When
    const verdict = classifyByteAudit(original, edited.bytes)

    // Then
    expect(verdict).toBe("editable_fields_only")
  })

  test("classifies_a_label_with_retyped_dates_and_moved_boxes_as_editable", () => {
    // Given / When
    const verdict = classifyByteAudit(makeEditableLafxTestFixture(), makeHandEditedLafxFixture())

    // Then
    expect(verdict).toBe("editable_fields_only")
  })

  test("classifies_changed_product_text_beside_retyped_dates_as_editable", () => {
    // Given: only the numbers matter (2026-10-29 owner decision).
    const template = makeEditableLafxWithProductTextFixture("한우 등심")
    const edited = makeEditableLafxWithProductTextFixture("한우 안심")

    // When / Then
    expect(classifyByteAudit(template, edited)).toBe("editable_fields_only")
  })

  test("classifies_a_label_without_locatable_date_fields_as_unsafe", () => {
    expect(classifyByteAudit(makeEditableLafxTestFixture(), makeLafxTestFixture("항정살"))).toBe(
      "unsafe",
    )
  })

  test("accepts_a_pre_ledger_date_only_output_without_an_unsafe_byte_block", async () => {
    // Given
    await setup()
    const original = makeDateEditableLafxTestFixture()
    await writeFile(originalLabelPath(), original)
    const edited = editLafxDates(original, {
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      practicalExpiry: Temporal.PlainDate.from("2026-09-07"),
    })
    if (!edited.ok) throw new Error(edited.reason)
    const currentRoot = await currentRootWith({ [labelRelativePath]: edited.bytes })

    // When
    const prepared = await prepareProvenanceValidation(request({ currentRoot }))

    // Then
    expect(prepared.kind).toBe("ready")
    if (prepared.kind === "ready") await prepared.cleanup()
  })

  test("resolves_the_xlsx_history_and_registers_the_workspace_on_a_first_run", async () => {
    // Given
    await setup()

    // When
    const prepared = await prepareProvenanceValidation(request())

    // Then
    expect(prepared.kind).toBe("ready")
    if (prepared.kind !== "ready") return
    expect(prepared.effectiveHistories.get(labelRelativePath)).toEqual({
      historyNumber: xlsxHistoryNumber,
      kind: "resolved",
      source: "xlsx",
    })
    expect(activeLedger().getWorkspace(prepared.workspaceId)).not.toBeNull()
    await prepared.cleanup()
  })

  test("passes_ambiguous_xlsx_products_through_as_mapping_required", async () => {
    // Given
    await setup()
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet("이력번호")
    sheet.addRow(["품목", "상품명", "원산지", "이력번호"])
    sheet.addRow(["수입 돼지고기", "수입삼겹살", "독일", xlsxHistoryNumber])
    sheet.addRow(["수입 돼지고기", "수입삼겹살", "칠레", externalHistoryNumber])
    await workbook.xlsx.writeFile(activeFixture().inventoryWorkbook)

    // When
    const prepared = await prepareProvenanceValidation(request())

    // Then
    expect(prepared.kind).toBe("mapping_required")
    if (prepared.kind !== "mapping_required") return
    expect(prepared.mappings).toHaveLength(1)
    expect(await stagingEntries()).toEqual([])
  })

  test("removes_the_staging_overlay_after_a_ready_session_is_cleaned_up", async () => {
    // Given
    await setup()
    const prepared = await prepareProvenanceValidation(request())
    if (prepared.kind !== "ready") throw new Error(prepared.kind)
    expect(await stagingEntries()).toHaveLength(1)

    // When
    await prepared.cleanup()

    // Then
    expect(await stagingEntries()).toEqual([])
  })

  test("leaves_no_staging_overlay_behind_when_the_run_is_blocked", async () => {
    // Given
    await setup()

    // When
    const prepared = await prepareProvenanceValidation(
      request({ historyGateway: unavailableGateway }),
    )

    // Then
    expect(prepared.kind).toBe("blocked")
    expect(await stagingEntries()).toEqual([])
  })

  test("blocks_when_a_committed_current_root_is_missing", async () => {
    // Given
    await setup()
    const missingRoot = join(activeFixture().root, "absent-current-root")

    // When
    const prepared = await prepareProvenanceValidation(request({ currentRoot: missingRoot }))

    // Then
    expect(prepared.kind).toBe("blocked")
    if (prepared.kind !== "blocked") return
    expect(prepared.reason).toBe("wrong_root")
  })

  test("blocks_when_the_current_root_holds_a_label_the_original_does_not", async () => {
    // Given
    await setup()
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeEditableLafxTestFixture(embeddedHistoryNumber),
      [otherLabelRelativePath]: makeEditableLafxTestFixture(embeddedHistoryNumber),
    })

    // When
    const prepared = await prepareProvenanceValidation(request({ currentRoot }))

    // Then
    expect(prepared.kind).toBe("blocked")
    if (prepared.kind !== "blocked") return
    expect(prepared.reason).toBe("membership_mismatch")
  })

  test("blocks_when_the_current_label_replaces_the_whole_document", async () => {
    // Given
    await setup()
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeLafxTestFixture("수정 위치 없음"),
    })

    // When
    const prepared = await prepareProvenanceValidation(request({ currentRoot }))

    // Then
    expect(prepared).toEqual({
      issue: {
        changeKind: "structure_changed",
        relativePath: labelRelativePath,
      },
      kind: "blocked",
      reason: "unsafe_byte_scope",
    })
  })

  test("prepares_a_label_whose_text_outside_the_editable_fields_changed", async () => {
    // Given
    await setup()
    await writeFile(
      originalLabelPath(),
      makeEditableLafxWithProductTextFixture("한우등심", embeddedHistoryNumber),
    )
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeEditableLafxWithProductTextFixture(
        "한우안심",
        embeddedHistoryNumber,
      ),
    })

    // When
    const prepared = await prepareProvenanceValidation(request({ currentRoot }))

    // Then
    expect(prepared.kind).toBe("ready")
    if (prepared.kind === "ready") await prepared.cleanup()
  })

  test("blocks_when_the_history_provider_cannot_be_reached", async () => {
    // Given
    await setup()

    // When
    const prepared = await prepareProvenanceValidation(
      request({ historyGateway: unavailableGateway }),
    )

    // Then
    expect(prepared.kind).toBe("blocked")
    if (prepared.kind !== "blocked") return
    expect(prepared.reason).toBe("provider_unavailable")
  })

  test("refuses_to_commit_a_baseline_without_a_verified_publication", async () => {
    // Given
    await setup()
    const prepared = await prepareProvenanceValidation(request())
    if (prepared.kind !== "ready") throw new Error(prepared.kind)

    // When
    const settlement = await prepared.settle({
      currentPath: join(activeFixture().outputDirectory, "이력번호(라벨지)"),
      kind: "published",
    })

    // Then
    expect(settlement.kind).toBe("recovery_required")
    expect(activeLedger().getActiveBaseline(prepared.workspaceId)).toBeNull()
    await prepared.cleanup()
  })

  test("uses_an_app_recorded_correction_ahead_of_the_xlsx_history", async () => {
    // Given
    await setup()

    // When
    const prepared = await prepareProvenanceValidation(
      request({ appCorrections: new Map([[labelRelativePath, thirdHistoryNumber]]) }),
    )

    // Then
    expect(prepared.kind).toBe("ready")
    if (prepared.kind !== "ready") return
    expect(prepared.effectiveHistories.get(labelRelativePath)).toEqual({
      historyNumber: thirdHistoryNumber,
      kind: "resolved",
      source: "adoption",
    })
    await prepared.cleanup()
  })

  test("keeps_an_app_recorded_correction_without_prompting_on_the_next_run", async () => {
    // Given
    await setup()
    const first = await prepareProvenanceValidation(
      request({ appCorrections: new Map([[labelRelativePath, thirdHistoryNumber]]) }),
    )
    if (first.kind !== "ready") throw new Error(first.kind)
    const firstPath = await publishPrepared(first, "app-correction")
    await first.settle({ currentPath: firstPath, kind: "published" })
    await first.cleanup()

    // When
    const second = await prepareProvenanceValidation(request({ currentRoot: firstPath }))

    // Then
    expect(second.kind).toBe("ready")
    if (second.kind !== "ready") return
    expect(second.effectiveHistories.get(labelRelativePath)).toEqual({
      historyNumber: thirdHistoryNumber,
      kind: "resolved",
      source: "adoption",
    })
    await second.cleanup()
  })

  test("auto_adopts_an_external_edit_that_already_matches_the_xlsx", async () => {
    // Given
    await setup()
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeEditableLafxTestFixture(xlsxHistoryNumber),
    })

    // When
    const prepared = await prepareProvenanceValidation(request({ currentRoot }))

    // Then
    expect(prepared.kind).toBe("ready")
    if (prepared.kind !== "ready") return
    expect(prepared.effectiveHistories.get(labelRelativePath)).toEqual({
      historyNumber: xlsxHistoryNumber,
      kind: "resolved",
      source: "xlsx",
    })
    const currentPath = await publishPrepared(prepared, "matching-current")
    await prepared.settle({ currentPath, kind: "published" })
    expect(
      activeLedger().getActiveAdoption(
        prepared.workspaceId,
        createHash("sha256").update(labelRelativePath).digest("hex").slice(0, 32),
      )?.adoptedHistoryNumber,
    ).toBe(xlsxHistoryNumber)
    await prepared.cleanup()
  })

  test("selects_a_strictly_newer_external_edit_without_review", async () => {
    // Given
    await setup()
    const before = await sha256Of(originalLabelPath())
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeEditableLafxTestFixture(externalHistoryNumber),
    })

    // When
    const prepared = await prepareProvenanceValidation(request({ currentRoot }))

    // Then
    expect(prepared.kind).toBe("ready")
    if (prepared.kind !== "ready") return
    expect(prepared.effectiveHistories.get(labelRelativePath)).toMatchObject({
      historyNumber: externalHistoryNumber,
      source: "external",
    })
    expect(await sha256Of(originalLabelPath())).toBe(before)
    await prepared.cleanup()
    expect(await stagingEntries()).toEqual([])
  })

  test("reuses_an_accepted_decision_instead_of_asking_for_review_again", async () => {
    // Given
    await setup()
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeEditableLafxTestFixture(externalHistoryNumber),
    })
    const first = await prepareProvenanceValidation(request({ currentRoot }))
    if (first.kind !== "ready") throw new Error(first.kind)
    const publishedPath = await publishPrepared(first, "reuse-adopted")
    await first.settle({ currentPath: publishedPath, kind: "published" })
    await first.cleanup()

    // When
    const second = await prepareProvenanceValidation(request({ currentRoot: publishedPath }))

    // Then
    expect(second.kind).toBe("ready")
    if (second.kind !== "ready") return
    expect(second.effectiveHistories.get(labelRelativePath)).toEqual({
      historyNumber: externalHistoryNumber,
      kind: "resolved",
      source: "adoption",
    })
    await second.cleanup()
  })

  test("rejects_prepared_sources_when_current_changes_before_publication", async () => {
    // Given
    await setup()
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeEditableLafxTestFixture(externalHistoryNumber),
    })
    const review = await prepareProvenanceValidation(request({ currentRoot }))
    if (review.kind !== "ready") throw new Error(review.kind)

    // When
    await writeFile(
      join(currentRoot, ...labelRelativePath.split("/")),
      makeEditableLafxTestFixture(thirdHistoryNumber),
    )
    const acceptance = await review.verifySources()

    // Then
    expect(acceptance).toEqual({ ok: false, source: "current" })
    await review.settle({ kind: "failed" })
    await review.cleanup()
  })

  test("retains_the_adoption_when_the_xlsx_catches_up_to_the_adopted_history", async () => {
    // Given
    await setup()
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeEditableLafxTestFixture(externalHistoryNumber),
    })
    const first = await prepareProvenanceValidation(request({ currentRoot }))
    if (first.kind !== "ready") throw new Error(first.kind)
    const firstPath = await publishPrepared(first, "adopt-current")
    await first.settle({ currentPath: firstPath, kind: "published" })
    await first.cleanup()
    await rewriteInventory(externalHistoryNumber)

    // When
    const second = await prepareProvenanceValidation(request({ currentRoot: firstPath }))

    // Then
    expect(second.kind).toBe("ready")
    if (second.kind !== "ready") return
    expect(second.effectiveHistories.get(labelRelativePath)).toEqual({
      historyNumber: externalHistoryNumber,
      kind: "resolved",
      source: "adoption",
    })
    await second.cleanup()
  })

  test("selects_a_newer_third_xlsx_over_the_db_candidate", async () => {
    // Given
    await setup()
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeEditableLafxTestFixture(externalHistoryNumber),
    })
    const first = await prepareProvenanceValidation(request({ currentRoot }))
    if (first.kind !== "ready") throw new Error(first.kind)
    const firstPath = await publishPrepared(first, "adopt-current")
    await first.settle({ currentPath: firstPath, kind: "published" })
    await first.cleanup()
    await rewriteInventory(thirdHistoryNumber)

    // When
    const second = await prepareProvenanceValidation(request({ currentRoot: firstPath }))

    // Then
    expect(second.kind).toBe("ready")
    if (second.kind !== "ready") return
    expect(second.effectiveHistories.get(labelRelativePath)).toMatchObject({
      historyNumber: thirdHistoryNumber,
      source: "xlsx",
    })
    await second.cleanup()
  })

  test("publishes_through_the_real_session_and_commits_the_baseline", async () => {
    // Given
    await setup()
    const active = activeFixture()
    const preparedRequest = request()
    const prepared = await prepareProvenanceValidation(preparedRequest)
    if (prepared.kind !== "ready") throw new Error(prepared.kind)
    const originalBefore = await sha256Of(originalLabelPath())

    // When
    const session = await runValidationSession(
      {
        inventoryWorkbook: active.inventoryWorkbook,
        labelFolder: prepared.labelFolder,
        manufacturingDate,
        outputDirectory: active.outputDirectory,
        sessionId: "provenance-e2e",
      },
      {
        effectiveHistories: prepared.effectiveHistories,
        historyGateway: prepared.historyGateway,
        observeOutputPhase: prepared.observeOutputPhase,
        verifyExternalSources: prepared.verifyExternalSources,
      },
    )
    if (!session.ok) throw new Error(JSON.stringify(session.error))
    const publishedPath = session.output?.currentPath ?? ""
    const settlement = await prepared.settle({ currentPath: publishedPath, kind: "published" })
    await prepared.cleanup()

    // Then
    expect(session.historySources).toEqual([{ relativePath: labelRelativePath, source: "xlsx" }])
    expect(settlement.kind).toBe("committed")
    const ledgerNow = activeLedger()
    expect(ledgerNow.getPublicationPhase(preparedRequest.runId)).toBe("published")
    expect(ledgerNow.getActiveBaseline(prepared.workspaceId)?.run.id).toBe(preparedRequest.runId)
    const roles = ledgerNow.getRunObservations(preparedRequest.runId).map((item) => item.role)
    expect(new Set(roles)).toEqual(new Set(["original", "field_current", "output_actual"]))
    expect(ledgerNow.getWorkspace(prepared.workspaceId)?.currentRoot).toContain("이력번호(라벨지)")
    expect(await stagingEntries()).toEqual([])
    expect(await sha256Of(originalLabelPath())).toBe(originalBefore)
  })

  test("blocks_when_the_immutable_original_changes_between_committed_runs", async () => {
    // Given
    await setup()
    const first = await prepareProvenanceValidation(request())
    if (first.kind !== "ready") throw new Error(first.kind)
    const currentPath = await publishPrepared(first, "immutable-original-baseline")
    const settled = await first.settle({ currentPath, kind: "published" })
    expect(settled.kind).toBe("committed")
    await first.cleanup()
    await writeFile(originalLabelPath(), makeEditableLafxTestFixture(thirdHistoryNumber))

    // When
    const second = await prepareProvenanceValidation(request({ currentRoot: currentPath }))

    // Then
    expect(second).toEqual({ kind: "blocked", reason: "source_race" })
    expect(await stagingEntries()).toEqual([])
  })

  test("treats_unchanged_published_output_as_the_baseline_current", async () => {
    // Given
    await setup()
    const first = await prepareProvenanceValidation(request())
    if (first.kind !== "ready") throw new Error(first.kind)
    const currentPath = await publishPrepared(first, "published-output-baseline")
    const settled = await first.settle({ currentPath, kind: "published" })
    expect(settled.kind).toBe("committed")
    await first.cleanup()

    // When
    const second = await prepareProvenanceValidation(request({ currentRoot: currentPath }))

    // Then
    expect(second.kind).toBe("ready")
    if (second.kind !== "ready") return
    expect(second.effectiveHistories.get(labelRelativePath)).toEqual({
      historyNumber: xlsxHistoryNumber,
      kind: "resolved",
      source: "adoption",
    })
    const labelKey = createHash("sha256").update(labelRelativePath).digest("hex").slice(0, 32)
    expect(
      activeLedger().getActiveAdoption(second.workspaceId, labelKey)?.adoptedHistoryNumber,
    ).toBe(xlsxHistoryNumber)
    await second.cleanup()
  })

  test("published_subset_uses_actual_output_and_original_fallback_fields", async () => {
    // Given
    await setup()
    const secondaryPath = "돼지고기/보조/수입삼겹살(구이용)500g.lafx"
    const secondaryOriginal = join(activeFixture().labelFolder, ...secondaryPath.split("/"))
    await mkdir(join(secondaryOriginal, ".."), { recursive: true })
    await writeFile(secondaryOriginal, makeEditableLafxTestFixture(embeddedHistoryNumber))
    const prepared = await prepareProvenanceValidation(request())
    if (prepared.kind !== "ready") throw new Error(prepared.kind)

    // When
    const session = await runValidationSession(
      {
        inventoryWorkbook: activeFixture().inventoryWorkbook,
        labelFolder: prepared.labelFolder,
        manufacturingDate,
        outputDirectory: activeFixture().outputDirectory,
        selection: { excludedRelativePaths: [secondaryPath], kind: "bulk" },
        sessionId: "published-subset",
      },
      {
        effectiveHistories: prepared.effectiveHistories,
        historyGateway: prepared.historyGateway,
        observeOutputPhase: prepared.observeOutputPhase,
        verifyExternalSources: prepared.verifyExternalSources,
      },
    )
    if (!session.ok) throw new Error(JSON.stringify(session.error))
    const currentPath = session.output?.currentPath
    if (currentPath === null || currentPath === undefined) throw new Error("Missing output")
    const settlement = await prepared.settle({ currentPath, kind: "published" })

    // Then
    expect(settlement).toEqual({ kind: "committed", outputObservations: 1 })
    const baseline = activeLedger().getActiveBaseline(prepared.workspaceId)
    const fields = baseline?.observations.filter((item) => item.role === "field_current") ?? []
    const outputs = baseline?.observations.filter((item) => item.role === "output_actual") ?? []
    const secondaryOriginalObservation = baseline?.observations.find(
      (item) => item.role === "original" && item.relativePath === secondaryPath,
    )
    expect(fields).toHaveLength(2)
    expect(outputs).toHaveLength(1)
    expect(fields.find((item) => item.relativePath === secondaryPath)?.contentSha256).toBe(
      secondaryOriginalObservation?.contentSha256,
    )
    await prepared.cleanup()
  })

  test("previous_backup_recovery_reanchors_the_same_published_path", async () => {
    // Given
    await setup()
    const first = await prepareProvenanceValidation(request())
    if (first.kind !== "ready") throw new Error(first.kind)
    const firstPath = await publishPrepared(first, "previous-backup-first")
    expect(await first.settle({ currentPath: firstPath, kind: "published" })).toMatchObject({
      kind: "committed",
    })
    await first.cleanup()
    const firstIdentity = await lstat(firstPath)
    const second = await prepareProvenanceValidation(request({ currentRoot: firstPath }))
    if (second.kind !== "ready") throw new Error(second.kind)
    const secondPath = await publishPrepared(second, "previous-backup-second")
    expect(await second.settle({ currentPath: secondPath, kind: "published" })).toMatchObject({
      kind: "committed",
    })
    await second.cleanup()
    const secondIdentity = await lstat(secondPath)
    expect(secondPath).toBe(firstPath)
    expect(`${secondIdentity.dev}:${secondIdentity.ino}`).not.toBe(
      `${firstIdentity.dev}:${firstIdentity.ino}`,
    )
    activeLedger().close()
    ledger = undefined
    const database = join(userData ?? "", "label-provenance.sqlite3")
    await writeFile(database, "corrupt primary")
    await writeFile(provenanceBackupPath(database), "corrupt current backup")
    const recovered = await openProvenanceLedger({ databasePath: database })
    expect(recovered).toMatchObject({ kind: "ready", restoredGeneration: "previous" })
    if (recovered.kind !== "ready") return
    ledger = recovered.ledger
    expect(activeLedger().getPreviousBackupRecovery(first.workspaceId)).toMatchObject({
      candidateRoot: null,
      candidateRootIdentity: null,
      workspaceId: first.workspaceId,
    })
    activeLedger().close()
    ledger = undefined
    const restarted = await openProvenanceLedger({ databasePath: database })
    expect(restarted).toMatchObject({ kind: "ready", restoredGeneration: null })
    if (restarted.kind !== "ready") return
    ledger = restarted.ledger

    // When
    const resumed = await prepareProvenanceValidation(request({ currentRoot: secondPath }))

    // Then
    expect(resumed.kind).toBe("ready")
    if (resumed.kind !== "ready") return
    expect(resumed.effectiveHistories.get(labelRelativePath)).toEqual({
      historyNumber: xlsxHistoryNumber,
      kind: "resolved",
      source: "adoption",
    })
    await resumed.cleanup()
    expect(activeLedger().getPreviousBackupRecovery(resumed.workspaceId)).toMatchObject({
      candidateRoot: await realpath(secondPath),
      candidateRootIdentity: expect.any(String),
    })
    activeLedger().close()
    ledger = undefined
    const rebound = await openProvenanceLedger({ databasePath: database })
    if (rebound.kind !== "ready") throw new Error(rebound.kind)
    ledger = rebound.ledger
    const retry = await prepareProvenanceValidation(request({ currentRoot: secondPath }))
    if (retry.kind !== "ready") throw new Error(retry.kind)
    const thirdPath = await publishPrepared(retry, "previous-backup-recovered")
    expect(await retry.settle({ currentPath: thirdPath, kind: "published" })).toMatchObject({
      kind: "committed",
    })
    await retry.cleanup()
    expect(activeLedger().getPreviousBackupRecovery(retry.workspaceId)).toBeNull()
  })

  test("stops_the_publication_when_the_original_changes_mid_run", async () => {
    // Given
    await setup()
    const active = activeFixture()
    const prepared = await prepareProvenanceValidation(request())
    if (prepared.kind !== "ready") throw new Error(prepared.kind)

    // When
    const session = await runValidationSession(
      {
        inventoryWorkbook: active.inventoryWorkbook,
        labelFolder: prepared.labelFolder,
        manufacturingDate,
        outputDirectory: active.outputDirectory,
        sessionId: "provenance-race",
      },
      {
        beforePublicationSourceVerification: async () => {
          await writeFile(originalLabelPath(), makeEditableLafxTestFixture(thirdHistoryNumber))
        },
        effectiveHistories: prepared.effectiveHistories,
        historyGateway: prepared.historyGateway,
        observeOutputPhase: prepared.observeOutputPhase,
        verifyExternalSources: prepared.verifyExternalSources,
      },
    )
    await prepared.cleanup()

    // Then
    expect(session.ok).toBe(false)
    if (session.ok) return
    expect(session.error).toEqual({ kind: "source_changed", source: "labels" })
    expect(await readdir(active.outputDirectory).catch(() => [])).toEqual([])
  })

  test("does_not_adopt_a_candidate_when_publication_fails", async () => {
    // Given
    await setup()
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeEditableLafxTestFixture(xlsxHistoryNumber),
    })

    // When
    const prepared = await prepareProvenanceValidation(request({ currentRoot }))
    if (prepared.kind !== "ready") throw new Error(prepared.kind)
    const settlement = await prepared.settle({ kind: "failed" })

    // Then
    expect(settlement).toEqual({ kind: "failed" })
    expect(
      activeLedger().getActiveAdoption(
        prepared.workspaceId,
        createHash("sha256").update(labelRelativePath).digest("hex").slice(0, 32),
      )?.adoptedHistoryNumber,
    ).toBeUndefined()
    await prepared.cleanup()
  })

  test("xlsx_catch_up_never_absorbs_db_protection_even_after_publication", async () => {
    // Given
    await setup()
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeEditableLafxTestFixture(externalHistoryNumber),
    })
    const review = await prepareProvenanceValidation(request({ currentRoot }))
    if (review.kind !== "ready") throw new Error(review.kind)
    const firstPath = await publishPrepared(review, "before-catchup")
    await review.settle({ currentPath: firstPath, kind: "published" })
    await review.cleanup()
    await rewriteInventory(externalHistoryNumber)
    const catchUp = await prepareProvenanceValidation(request({ currentRoot: firstPath }))
    if (catchUp.kind !== "ready") throw new Error(catchUp.kind)
    const labelKey = createHash("sha256").update(labelRelativePath).digest("hex").slice(0, 32)
    const adoption = activeLedger().getActiveAdoption(catchUp.workspaceId, labelKey)
    if (adoption === null) throw new Error("Missing active adoption")

    // When
    await catchUp.settle({ kind: "failed" })
    await catchUp.cleanup()
    const retry = await prepareProvenanceValidation(request({ currentRoot: firstPath }))
    if (retry.kind !== "ready") throw new Error(retry.kind)
    const currentPath = await publishPrepared(retry, "absorb-after-publish")
    const settlement = await retry.settle({ currentPath, kind: "published" })

    // Then
    expect(activeLedger().getAdoption(adoption.id)?.status).toBe("active")
    expect(settlement.kind).toBe("committed")
    await retry.cleanup()
  })

  test("rejects_a_legacy_xlsx_review_choice_instead_of_regressing", async () => {
    // Given
    await setup()
    const currentRoot = await currentRootWith({
      [labelRelativePath]: makeEditableLafxTestFixture(externalHistoryNumber),
    })
    const firstRequest = request({ currentRoot })
    const prepared = await prepareProvenanceValidation(firstRequest)
    if (prepared.kind !== "ready") throw new Error(prepared.kind)
    const token = {
      candidateHistories: { current: externalHistoryNumber, xlsx: xlsxHistoryNumber },
      currentContentSha256: await sha256Of(join(currentRoot, labelRelativePath)),
      productMappingKey: "legacy-product",
      reason: "novel_external_conflict" as const,
      relativePath: labelRelativePath,
      workspaceId: prepared.workspaceId,
    }
    await prepared.cleanup()

    // When: a serialized v1 review cannot override the new latest-date decision
    const acceptance = await acceptProvenanceReview(request({ currentRoot }), token, "xlsx")

    // Then
    expect(acceptance).toEqual({ kind: "rejected", reason: "source_changed" })
    expect(
      activeLedger().getActiveAdoption(
        prepared.workspaceId,
        createHash("sha256").update(labelRelativePath).digest("hex").slice(0, 32),
      ),
    ).toBeNull()
  })

  test("returns_recovery_required_instead_of_completed_when_settlement_cannot_commit", async () => {
    // Given
    await setup()
    const active = activeFixture()

    // When
    const result = await withProvenanceRun(
      {
        currentRoot: null,
        historyGateway: routedGateway(),
        ledger: activeLedger(),
        mappingBindings: [],
        settings: {
          archiveDirectory: "",
          inventoryWorkbook: active.inventoryWorkbook,
          labelFolder: active.labelFolder,
          meatWatchSystemId: "configured",
          openAtLogin: false,
          outputDirectory: active.outputDirectory,
        },
        stagingParentPath: userData ?? "",
      },
      async () => ({
        publishedPath: join(active.outputDirectory, "missing"),
        result: { kind: "completed" },
      }),
    )

    // Then
    expect(result).toEqual({
      evidencePath: join(active.outputDirectory, "missing"),
      kind: "blocked",
      message: "출력은 보존했지만 이력 원장 확정을 완료하지 못했습니다.",
      reason: "publication_recovery_required",
    })
  })

  test("commits_a_verified_all_excluded_run_without_publication", async () => {
    // Given
    await setup()
    const active = activeFixture()
    const originalRoot = await realpath(active.labelFolder)

    // When
    const result = await withProvenanceRun(
      {
        currentRoot: null,
        historyGateway: routedGateway(),
        ledger: activeLedger(),
        mappingBindings: [],
        settings: {
          archiveDirectory: "",
          inventoryWorkbook: active.inventoryWorkbook,
          labelFolder: active.labelFolder,
          meatWatchSystemId: "configured",
          openAtLogin: false,
          outputDirectory: active.outputDirectory,
        },
        stagingParentPath: userData ?? "",
      },
      async (prepared) => {
        const session = await runValidationSession(
          {
            inventoryWorkbook: active.inventoryWorkbook,
            labelFolder: prepared.labelFolder,
            manufacturingDate,
            outputDirectory: active.outputDirectory,
            selection: { excludedRelativePaths: [labelRelativePath], kind: "bulk" },
            sessionId: "all-excluded-provenance",
          },
          {
            effectiveHistories: prepared.effectiveHistories,
            historyGateway: prepared.historyGateway,
            observeOutputPhase: prepared.observeOutputPhase,
            verifyExternalSources: prepared.verifyExternalSources,
          },
        )
        if (!session.ok) throw new Error(JSON.stringify(session.error))
        return { publishedPath: session.output?.currentPath ?? null, result: { kind: "completed" } }
      },
    )

    // Then
    expect(result).toEqual({ kind: "ran", result: { kind: "completed" } })
    const workspaceId = createHash("sha256").update(originalRoot).digest("hex").slice(0, 32)
    expect(activeLedger().getActiveBaseline(workspaceId)?.run.status).toBe("committed")
    expect(activeLedger().getWorkspace(workspaceId)?.currentRoot).toBe(originalRoot)
    expect(
      activeLedger()
        .getRunObservations(activeLedger().getActiveBaseline(workspaceId)?.run.id ?? "missing")
        .some((observation) => observation.role === "output_actual"),
    ).toBe(false)
    expect(await readdir(active.outputDirectory).catch(() => [])).toEqual([])
  })

  test("interrupts_the_run_and_cleans_staging_when_validation_throws", async () => {
    // Given
    await setup()
    const active = activeFixture()
    const workspaceId = createHash("sha256")
      .update(await realpath(active.labelFolder))
      .digest("hex")
      .slice(0, 32)

    // When
    const run = withProvenanceRun(
      {
        currentRoot: null,
        historyGateway: routedGateway(),
        ledger: activeLedger(),
        mappingBindings: [],
        settings: {
          archiveDirectory: "",
          inventoryWorkbook: active.inventoryWorkbook,
          labelFolder: active.labelFolder,
          meatWatchSystemId: "configured",
          openAtLogin: false,
          outputDirectory: active.outputDirectory,
        },
        stagingParentPath: userData ?? "",
      },
      async () => {
        throw new Error("validation crashed")
      },
    )

    // Then
    await expect(run).rejects.toThrow("validation crashed")
    expect(activeLedger().getInterruptedRuns(workspaceId)).toHaveLength(1)
    expect(await stagingEntries()).toEqual([])
  })

  test("closes_the_ledger_at_most_once_across_shutdown_events", async () => {
    // Given
    let closes = 0
    const close = createLedgerCloser({
      close: () => {
        closes += 1
      },
    })

    // When
    close()
    close()

    // Then
    expect(closes).toBe(1)
  })
})
