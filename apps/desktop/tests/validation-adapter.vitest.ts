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
import {
  createDesktopMeatWatchGateway,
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

  it("runs the real copy-only session with explicitly injected QA dependencies", async () => {
    fixture = await createSessionFixture(
      [["돼지고기", "항정살", "국내산", "915047900063"]],
      ["항정살(구이용)500g.lafx", "항정살(수육용)500g.lafx"],
    )
    const sourceHashesBefore = await fixture.sourceHashes()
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
      { mode: "bulk" },
      {
        manufacturingDate: Temporal.PlainDate.from("2026-07-30"),
        meatWatch,
        sessionId: "desktop-happy-path",
      },
    )

    expect(result).toMatchObject({
      dateOnlyLabels: [],
      editedCount: 2,
      failedFiles: [],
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
      { mode: "bulk" },
      {
        manufacturingDate: Temporal.PlainDate.from("2026-07-30"),
        meatWatch,
        sessionId: "desktop-skipped-label",
      },
    )

    expect(result).toMatchObject({
      editedCount: 2,
      kind: "completed",
      dateOnlyLabels: [
        {
          kind: "missing_history_number",
          partName: "가브리살",
          relativePath: "가브리살500g(구이용).lafx",
          sourceRow: 3,
        },
      ],
    })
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
      { mode: "bulk" },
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

    expect(await gateway.checkConnection()).toEqual({ kind: "connected" })
    expect(requestedUrls[0]).toContain(
      "/selectDistbHistInfoWsrvDetail/shop2000/803003009023/list.do",
    )
  })
})
