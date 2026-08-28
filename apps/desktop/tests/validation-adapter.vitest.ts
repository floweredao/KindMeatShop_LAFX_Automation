import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { afterEach, describe, expect, it } from "vitest"
import { makeLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
  type SessionFixture,
} from "../../../tests/session-test-support.ts"
import { listDesktopLabelFiles } from "../electron/label-list-adapter.ts"
import {
  createDesktopMeatWatchGateway,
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
      makeLafxTestFixture("수정 위치 없음"),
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

it("explains_that_domestic_history_requires_the_official_mtrace_api", () => {
  const message = errorMessage({
    cause: { kind: "unsupported_domestic_record" },
    historyNumber: "130000000001",
    kind: "meatwatch_lookup_failed",
  })

  expect(message).toBe(
    "국내산 이력번호는 축산물이력제(MTrace) 공식 API 연동 전에는 자동 확인할 수 없습니다.",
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

      expect(result).toEqual({
        kind: "loaded",
        labelFolder: listedFixture.labelFolder,
        relativePaths: ["냉장/꽃등심500g.lafx", "돼지고기/항정살500g.lafx"],
      })
    } finally {
      await removeSessionFixture(listedFixture)
    }
  })
})

describe("createDesktopMeatWatchGateway", () => {
  it("MW-DESKTOP-001 connects the persisted system ID to the official adapter", async () => {
    const requestedUrls: string[] = []
    const gateway = createDesktopMeatWatchGateway(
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
