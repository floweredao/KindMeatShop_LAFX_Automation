// @vitest-environment node

import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { afterEach, describe, expect, it, vi } from "vitest"
import { makeLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
  type SessionFixture,
} from "../../../tests/session-test-support.ts"
import { listDesktopLabelFiles } from "../electron/label-list-adapter.ts"
import { createLedgerCloser, openProvenanceLedger } from "../electron/provenance-ledger.ts"
import type { DesktopProvenanceInput } from "../electron/provenance-validation-desktop.ts"
import * as provenanceDesktop from "../electron/provenance-validation-desktop.ts"
import {
  createDesktopHistoryGateway,
  errorMessage,
  runDesktopValidation,
} from "../electron/validation-adapter.ts"

describe("runDesktopValidation", () => {
  let fixture: SessionFixture | null = null

  afterEach(async () => {
    if (fixture !== null) {
      await removeSessionFixture(fixture)
      fixture = null
    }
  })

  it("uses the safe default archive when the saved archive setting is empty", async () => {
    fixture = await createSessionFixture(
      [["돼지고기", "항정살", "국내산", "915047900063"]],
      ["항정살(구이용)500g.lafx", "항정살(수육용)500g.lafx"],
    )
    const sourceHashesBefore = await fixture.sourceHashes()
    const meatWatch = createFixtureGateway({
      "915047900063": "2025-02-14",
      "951089200145": "2025-02-14",
    }).gateway

    const result = await runDesktopValidation(
      {
        archiveDirectory: "   ",
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        meatWatchSystemId: "qa-local",
        openAtLogin: false,
        outputDirectory: fixture.outputDirectory,
      },
      {
        excludedLabelPaths: [],
        listedLabelFolder: fixture.labelFolder,
        listedLabelPaths: ["항정살(구이용)500g.lafx", "항정살(수육용)500g.lafx"],
        mode: "bulk",
      },
      {
        manufacturingDate: Temporal.PlainDate.from("2026-07-30"),
        meatWatch,
        sessionId: "desktop-happy-path",
      },
    )

    expect(result).toMatchObject({
      editedCount: 2,
      failedFiles: [],
      historySources: [
        { relativePath: "항정살(구이용)500g.lafx", source: "xlsx" },
        { relativePath: "항정살(수육용)500g.lafx", source: "xlsx" },
      ],
      kind: "completed",
      modifiedFiles: ["항정살(구이용)500g.lafx", "항정살(수육용)500g.lafx"],
      replacementList: [],
    })
    if (result.kind !== "completed" || result.outputPath === null) {
      throw new Error("Expected a completed desktop validation with an output path")
    }
    expect(await readFile(join(result.outputPath, "항정살(구이용)500g.lafx"))).not.toEqual(
      await readFile(join(fixture.labelFolder, "항정살(구이용)500g.lafx")),
    )
    expect(await fixture.sourceHashes()).toEqual(sourceHashesBefore)
  })

  it("reports_blank_history_label_without_blocking_other_label_output", async () => {
    fixture = await createSessionFixture(
      [
        ["돼지고기", "항정살", "국내산", "915047900063"],
        ["돼지고기", "가브리살", "국내산", null],
      ],
      ["항정살500g.lafx", "가브리살500g(구이용).lafx"],
    )
    const meatWatch = createFixtureGateway({
      "915047900063": "2025-02-14",
      "951089200145": "2025-02-14",
    }).gateway

    const result = await runDesktopValidation(
      {
        archiveDirectory: join(fixture.root, "archive"),
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        meatWatchSystemId: "qa-local",
        openAtLogin: false,
        outputDirectory: fixture.outputDirectory,
      },
      {
        excludedLabelPaths: [],
        listedLabelFolder: fixture.labelFolder,
        listedLabelPaths: ["가브리살500g(구이용).lafx", "항정살500g.lafx"],
        mode: "bulk",
      },
      {
        manufacturingDate: Temporal.PlainDate.from("2026-07-30"),
        meatWatch,
        sessionId: "desktop-skipped-label",
      },
    )

    expect(result).toMatchObject({
      editedCount: 2,
      kind: "completed",
      historySources: [
        { relativePath: "항정살500g.lafx", source: "xlsx" },
        { relativePath: "가브리살500g(구이용).lafx", source: "embedded" },
      ],
    })
  })

  it("serializes_replacement_notices_without_internal_source_row", async () => {
    fixture = await createSessionFixture(
      [["돼지고기", "항정살", "국내산", "915047900063"]],
      ["항정살500g.lafx"],
    )

    const result = await runDesktopValidation(
      {
        archiveDirectory: join(fixture.root, "archive"),
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        meatWatchSystemId: "qa-local",
        openAtLogin: false,
        outputDirectory: fixture.outputDirectory,
      },
      {
        excludedLabelPaths: [],
        listedLabelFolder: fixture.labelFolder,
        listedLabelPaths: ["항정살500g.lafx"],
        mode: "bulk",
      },
      {
        manufacturingDate: Temporal.PlainDate.from("2026-07-30"),
        meatWatch: createFixtureGateway({ "915047900063": "2024-10-30" }).gateway,
        sessionId: "desktop-warning",
      },
    )

    expect(result.kind).toBe("completed")
    if (result.kind !== "completed") return
    expect(result.replacementList).toHaveLength(1)
    expect(Object.hasOwn(result.replacementList[0] ?? {}, "sourceRow")).toBe(false)
  })

  it("names_the_matched_label_when_safe_edit_targets_are_missing", async () => {
    fixture = await createSessionFixture(
      [["돼지고기", "항정살", "국내산", "915047900063"]],
      ["항정살500g.lafx"],
    )
    await writeFile(
      join(fixture.labelFolder, "항정살500g.lafx"),
      makeLafxTestFixture("수정 위치 없음\n소비기한: 제조일로부터 4개월"),
    )
    const meatWatch = createFixtureGateway({
      "915047900063": "2025-02-14",
    }).gateway

    const result = await runDesktopValidation(
      {
        archiveDirectory: join(fixture.root, "archive"),
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        meatWatchSystemId: "qa-local",
        openAtLogin: false,
        outputDirectory: fixture.outputDirectory,
      },
      {
        excludedLabelPaths: [],
        listedLabelFolder: fixture.labelFolder,
        listedLabelPaths: ["항정살500g.lafx"],
        mode: "bulk",
      },
      {
        manufacturingDate: Temporal.PlainDate.from("2026-07-30"),
        meatWatch,
        sessionId: "desktop-uneditable-label",
      },
    )

    expect(result).toMatchObject({
      editedCount: 0,
      failedFiles: [{ reason: "editable_fields_not_unique", relativePath: "항정살500g.lafx" }],
      kind: "completed",
      modifiedFiles: [],
      outputPath: null,
    })
  })

  it("passes_an_entered_history_correction_to_the_provenance_coordinator", async () => {
    // Given
    fixture = await createSessionFixture(
      [["돼지고기", "항정살", "국내산", "915047900063"]],
      ["돼지고기/항정살500g.lafx"],
    )
    const userData = await mkdtemp(join(tmpdir(), "kindmeat-correction-propagation-"))
    const opened = await openProvenanceLedger({
      databasePath: join(userData, "label-provenance.sqlite3"),
    })
    if (opened.kind !== "ready") throw new Error(`Expected a ready ledger: ${opened.kind}`)
    const closeLedger = createLedgerCloser(opened.ledger)
    let capturedInput: DesktopProvenanceInput | undefined
    const coordinator = vi
      .spyOn(provenanceDesktop, "withProvenanceRun")
      .mockImplementation(async (input) => {
        capturedInput = input
        return {
          kind: "blocked",
          message: "captured",
          reason: "captured",
        }
      })

    try {
      // When
      await runDesktopValidation(
        {
          archiveDirectory: "",
          inventoryWorkbook: fixture.inventoryWorkbook,
          labelFolder: fixture.labelFolder,
          meatWatchSystemId: "qa-local",
          openAtLogin: false,
          outputDirectory: fixture.outputDirectory,
        },
        {
          excludedLabelPaths: [],
          historyCorrection: {
            historyNumber: "912009700435",
            relativePath: "돼지고기/항정살500g.lafx",
          },
          listedLabelFolder: fixture.labelFolder,
          listedLabelPaths: ["돼지고기/항정살500g.lafx"],
          mode: "bulk",
        },
        {
          historyGateway: {
            checkConnections: async () => ({ ok: true }),
            lookupSlaughterPeriod: async () => ({
              ok: false,
              error: { kind: "unknown_record" },
            }),
          },
          manufacturingDate: Temporal.PlainDate.from("2026-07-30"),
          provenance: {
            currentRoot: null,
            ledger: opened.ledger,
            stagingParentPath: userData,
          },
          sessionId: "desktop-correction-propagation",
        },
      )

      // Then
      expect(capturedInput?.appCorrections).toEqual(
        new Map([["돼지고기/항정살500g.lafx", "912009700435"]]),
      )
    } finally {
      coordinator.mockRestore()
      closeLedger()
      await rm(userData, { force: true, recursive: true })
    }
  })

  it("rejects_an_individual_correction_for_a_different_relative_label", async () => {
    // Given
    fixture = await createSessionFixture(
      [["돼지고기", "항정살", "국내산", "915047900063"]],
      ["돼지고기/항정살500g.lafx", "돼지고기/목살500g.lafx"],
    )
    const userData = await mkdtemp(join(tmpdir(), "kindmeat-correction-mismatch-"))
    const opened = await openProvenanceLedger({
      databasePath: join(userData, "label-provenance.sqlite3"),
    })
    if (opened.kind !== "ready") throw new Error(`Expected a ready ledger: ${opened.kind}`)
    const closeLedger = createLedgerCloser(opened.ledger)
    const coordinator = vi.spyOn(provenanceDesktop, "withProvenanceRun")

    try {
      // When
      const result = await runDesktopValidation(
        {
          archiveDirectory: "",
          inventoryWorkbook: fixture.inventoryWorkbook,
          labelFolder: fixture.labelFolder,
          meatWatchSystemId: "qa-local",
          openAtLogin: false,
          outputDirectory: fixture.outputDirectory,
        },
        {
          historyCorrection: {
            historyNumber: "912009700435",
            relativePath: "돼지고기/목살500g.lafx",
          },
          labelPath: join(fixture.labelFolder, "돼지고기", "항정살500g.lafx"),
          mode: "individual",
        },
        {
          historyGateway: {
            checkConnections: async () => ({ ok: true }),
            lookupSlaughterPeriod: async () => ({
              ok: false,
              error: { kind: "unknown_record" },
            }),
          },
          manufacturingDate: Temporal.PlainDate.from("2026-07-30"),
          provenance: {
            currentRoot: null,
            ledger: opened.ledger,
            stagingParentPath: userData,
          },
          sessionId: "desktop-correction-mismatch",
        },
      )

      // Then
      expect(result).toEqual({
        kind: "blocked",
        message: "선택한 라벨과 이력번호 수정 대상이 다릅니다. 다시 선택하세요.",
        reason: "invalid_history_correction",
      })
      expect(coordinator).not.toHaveBeenCalled()
    } finally {
      coordinator.mockRestore()
      closeLedger()
      await rm(userData, { force: true, recursive: true })
    }
  })

  it("removes_the_consumed_correction_when_re_rooting_an_individual_run", () => {
    const staged = provenanceDesktop.stagedValidationRequest(
      {
        historyCorrection: {
          historyNumber: "912009700435",
          relativePath: "돼지고기/항정살500g.lafx",
        },
        labelPath: "C:\\KindMeat\\Labels\\돼지고기\\항정살500g.lafx",
        mode: "individual",
      },
      "C:\\KindMeat\\Labels",
      "C:\\KindMeat\\AppData\\staging",
    )

    expect(staged).toEqual({
      labelPath: "C:\\KindMeat\\AppData\\staging\\돼지고기\\항정살500g.lafx",
      mode: "individual",
    })
  })

  it("keeps_POSIX_staged_paths_in_the_POSIX_dialect", () => {
    const staged = provenanceDesktop.stagedValidationRequest(
      {
        historyCorrection: {
          historyNumber: "912009700435",
          relativePath: "돼지고기/항정살500g.lafx",
        },
        labelPath: "/tmp/kindmeat/labels/돼지고기/항정살500g.lafx",
        mode: "individual",
      },
      "/tmp/kindmeat/labels",
      "/tmp/kindmeat/staging",
    )

    expect(staged).toEqual({
      labelPath: "/tmp/kindmeat/staging/돼지고기/항정살500g.lafx",
      mode: "individual",
    })
  })

  it("removes_the_consumed_correction_when_staging_a_bulk_run", () => {
    const staged = provenanceDesktop.stagedValidationRequest(
      {
        excludedLabelPaths: [],
        historyCorrection: {
          historyNumber: "912009700435",
          relativePath: "돼지고기/항정살500g.lafx",
        },
        listedLabelFolder: "C:\\KindMeat\\Labels",
        listedLabelPaths: ["돼지고기/항정살500g.lafx"],
        mode: "bulk",
      },
      "C:\\KindMeat\\Labels",
      "C:\\KindMeat\\AppData\\staging",
    )

    expect(staged).toEqual({
      excludedLabelPaths: [],
      listedLabelFolder: "C:\\KindMeat\\Labels",
      listedLabelPaths: ["돼지고기/항정살500g.lafx"],
      mode: "bulk",
    })
  })

  it("blocks_when_the_list_was_loaded_from_a_different_source_folder", async () => {
    fixture = await createSessionFixture([], ["냉장/꽃등심500g.lafx"])
    const settings = {
      archiveDirectory: join(fixture.root, "archive"),
      inventoryWorkbook: fixture.inventoryWorkbook,
      labelFolder: fixture.labelFolder,
      meatWatchSystemId: "qa-local",
      openAtLogin: false,
      outputDirectory: fixture.outputDirectory,
    }

    const result = await runDesktopValidation(
      settings,
      {
        excludedLabelPaths: [],
        listedLabelFolder: join(fixture.root, "other-labels"),
        listedLabelPaths: ["냉장/꽃등심500g.lafx"],
        mode: "bulk",
      },
      {
        manufacturingDate: Temporal.PlainDate.from("2026-07-30"),
        meatWatch: createFixtureGateway({ "951089200145": "2025-02-14" }).gateway,
        sessionId: "desktop-folder-binding",
      },
    )

    expect(result).toEqual({
      kind: "blocked",
      message: "원본 라벨 폴더가 바뀌었습니다. 파일 목록을 다시 확인하세요.",
      reason: "label_folder_changed",
    })
  })
})

it("redacts the Windows user path from recovery failure messages", () => {
  const message = errorMessage({
    cause: {
      kind: "recovery_failed",
      recoveryPath: "C:\\Users\\minsu\\Desktop\\Output\\.생성 라벨.previous.session",
    },
    kind: "output_failed",
  })

  expect(message).toBe(
    "이전 출력 복구에 실패했습니다. 출력 폴더 안의 .생성 라벨.previous.session 폴더를 보존했습니다.",
  )
  expect(message).not.toContain("C:\\Users")
})

it("explains_that_unsupported_domestic_history_needs_number_review", () => {
  const message = errorMessage({
    cause: { kind: "unsupported_domestic_record" },
    historyNumber: "130000000001",
    kind: "meatwatch_lookup_failed",
  })

  expect(message).toBe(
    "이 번호는 국내 소·돼지 Mtrace API 조회 대상이 아닙니다. 이력번호를 확인하세요.",
  )
  expect(message).not.toContain("미등록")
})

describe("listDesktopLabelFiles", () => {
  it("returns_sorted_relative_paths_from_the_saved_source_folder", async () => {
    const listedFixture = await createSessionFixture(
      [],
      ["돼지고기/항정살500g.lafx", "냉장/꽃등심500g.lafx"],
    )
    try {
      const result = await listDesktopLabelFiles(listedFixture.labelFolder)

      const relativePaths = ["냉장/꽃등심500g.lafx", "돼지고기/항정살500g.lafx"]
      const labels = await Promise.all(
        relativePaths.map(async (relativePath) => ({
          relativePath,
          modifiedAt: (
            await stat(join(listedFixture.labelFolder, relativePath))
          ).mtime.toISOString(),
        })),
      )
      expect(result).toEqual({
        kind: "loaded",
        labelFolder: listedFixture.labelFolder,
        labels,
        relativePaths,
      })
    } finally {
      await removeSessionFixture(listedFixture)
    }
  })
})

describe("createDesktopHistoryGateway", () => {
  it("MW-DESKTOP-001 connects the persisted system ID to the official adapter", async () => {
    const requestedUrls: string[] = []
    const gateway = createDesktopHistoryGateway(
      {
        archiveDirectory: "",
        inventoryWorkbook: "",
        labelFolder: "",
        meatWatchSystemId: "shop2000",
        openAtLogin: false,
        outputDirectory: "",
      },
      async (input) => {
        requestedUrls.push(String(input))
        return Response.json({
          butchfromDt: "2013-11-27",
          butchtoDt: "2013-12-10",
          distbIdntfcNo: "803003009023",
          returnCode: "0",
        })
      },
    )

    expect(await gateway.checkConnections(["meatwatch_import"])).toEqual({ ok: true })
    expect(requestedUrls[0]).toContain(
      "/selectDistbHistInfoWsrvDetail/shop2000/803003009023/list.do",
    )
  })
})
