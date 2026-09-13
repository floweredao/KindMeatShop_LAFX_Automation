import { expect, test } from "bun:test"
import { access, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { createBlockedMeatWatchGateway } from "../src/meatwatch-gateway.ts"
import { runValidationSession } from "../src/validation-session.ts"
import {
  makeEditableLafxTestFixture,
  makeHistoryOnlyLafxTestFixture,
  makeLafxTestFixture,
} from "./lafx-test-fixture.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
} from "./session-test-support.ts"

async function outputExists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  )
}

test("session_blocks_before_output_when_meatwatch_is_unconfigured", async () => {
  // Given
  const fixture = await createSessionFixture(
    [["수입 돼지고기", "항정살", "칠레산", "912009700435"]],
    ["항정살500g.lafx"],
  )

  try {
    // When
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-001",
      },
      { meatWatch: createBlockedMeatWatchGateway("unconfigured") },
    )

    // Then
    expect(result).toEqual({
      ok: false,
      error: {
        failures: [{ provider: "meatwatch_import", reason: "unconfigured" }],
        kind: "trace_sources_blocked",
      },
    })
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("standard_embedded_history_session_reports_an_unregistered_number", async () => {
  const relativePath = "꽃등심500g.lafx"
  const fixture = await createSessionFixture(
    [["수입 소고기", "꽃등심", "호주산", null]],
    [relativePath],
    "900000000999",
  )
  const sourceHashes = await fixture.sourceHashes()
  const { gateway, lookups } = createFixtureGateway({})

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-embedded-unknown-history",
      },
      { meatWatch: gateway },
    )

    expect(result).toMatchObject({
      historySources: [],
      failedFiles: [
        {
          reason: "history_number_not_registered",
          relativePath,
        },
      ],
      modifiedFiles: [],
      ok: true,
      output: null,
    })
    expect(lookups).toEqual(["900000000999"])
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
    expect(await fixture.sourceHashes()).toEqual(sourceHashes)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("cold_session_reports_an_unregistered_embedded_history", async () => {
  const relativePath = "냉장/호주 앞다리살500g.lafx"
  const embeddedHistoryNumber = "130000000999"
  const fixture = await createSessionFixture(
    [["수입 돼지고기", "호주 앞다리살", "호주산", null]],
    [relativePath],
    embeddedHistoryNumber,
  )
  const sourceHashes = await fixture.sourceHashes()
  const { gateway, lookups } = createFixtureGateway({})

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-cold-unknown-history",
      },
      { meatWatch: gateway },
    )

    expect(result).toMatchObject({
      historySources: [],
      failedFiles: [
        {
          reason: "history_number_not_registered",
          relativePath,
        },
      ],
      modifiedFiles: [],
      ok: true,
      output: null,
    })
    expect(lookups).toEqual([embeddedHistoryNumber])
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
    expect(await fixture.sourceHashes()).toEqual(sourceHashes)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("standard_embedded_history_session_reports_an_invalid_number", async () => {
  const relativePath = "꽃등심500g.lafx"
  const fixture = await createSessionFixture(
    [["수입 소고기", "꽃등심", "호주산", null]],
    [relativePath],
    "invalid history",
  )
  const sourceHashes = await fixture.sourceHashes()
  const { gateway, lookups } = createFixtureGateway({})

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-embedded-invalid-history",
      },
      { meatWatch: gateway },
    )

    expect(result).toMatchObject({
      historySources: [],
      failedFiles: [
        {
          reason: "invalid_history_number",
          relativePath,
        },
      ],
      modifiedFiles: [],
      ok: true,
      output: null,
    })
    expect(lookups).toEqual([])
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
    expect(await fixture.sourceHashes()).toEqual(sourceHashes)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("embedded_history_session_excludes_an_output_edit_failure_from_success_labels", async () => {
  const fixture = await createSessionFixture(
    [
      ["수입 소고기", "실패", "호주산", null],
      ["수입 소고기", "성공", "호주산", null],
    ],
    ["냉장/실패500g.lafx", "냉장/성공500g.lafx"],
  )
  const { gateway, lookups } = createFixtureGateway({ "951089200145": "2025-05-01" })

  try {
    // Keep valid history and duration entities, but deliberately omit editable dates.
    await writeFile(
      join(fixture.labelFolder, "냉장", "실패500g.lafx"),
      Buffer.concat([
        makeHistoryOnlyLafxTestFixture(),
        makeLafxTestFixture("소비기한:제조일로부터 6개월").subarray(320),
      ]),
    )
    const sourceHashes = await fixture.sourceHashes()
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-embedded-partial-edit",
      },
      { meatWatch: gateway },
    )

    expect(result).toMatchObject({
      historySources: [{ relativePath: "냉장/성공500g.lafx", source: "embedded" }],
      failedFiles: [
        {
          reason: "editable_fields_not_unique",
          relativePath: "냉장/실패500g.lafx",
        },
      ],
      modifiedFiles: ["냉장/성공500g.lafx"],
      ok: true,
    })
    if (!result.ok || result.output === null || result.output.currentPath === null) {
      throw new Error("Expected only the editable label to be published")
    }
    expect(await outputExists(join(result.output.currentPath, "냉장/성공500g.lafx"))).toBe(true)
    expect(await outputExists(join(result.output.currentPath, "냉장/실패500g.lafx"))).toBe(false)
    expect(lookups).toEqual(["951089200145"])
    expect(await fixture.sourceHashes()).toEqual(sourceHashes)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("session_aborts_when_label_changes_during_api_lookup", async () => {
  // Given
  const fixture = await createSessionFixture(
    [["수입 돼지고기", "항정살", "칠레산", "912009700435"]],
    ["항정살500g.lafx"],
  )
  const labelPath = join(fixture.labelFolder, "항정살500g.lafx")
  const { gateway } = createFixtureGateway({ "912009700435": "2025-03-16" }, async () =>
    writeFile(labelPath, "changed-during-session", "utf8"),
  )

  try {
    // When
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-001",
      },
      { meatWatch: gateway },
    )

    // Then
    expect(result).toEqual({
      ok: false,
      error: { kind: "source_changed", source: "labels" },
    })
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("session_aborts_when_inventory_workbook_changes_during_api_lookup", async () => {
  // Given
  const fixture = await createSessionFixture(
    [["수입 돼지고기", "항정살", "칠레산", "912009700435"]],
    ["항정살500g.lafx"],
  )
  const { gateway } = createFixtureGateway({ "912009700435": "2025-03-16" }, async () =>
    writeFile(fixture.inventoryWorkbook, "changed-during-session", "utf8"),
  )

  try {
    // When
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-001",
      },
      { meatWatch: gateway },
    )

    // Then
    expect(result).toEqual({
      ok: false,
      error: { kind: "source_changed", source: "inventory_workbook" },
    })
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("session_reports_a_matched_label_with_no_unique_edit_targets_without_publishing_it", async () => {
  // Given
  const fixture = await createSessionFixture(
    [["수입 돼지고기", "항정살", "칠레산", "912009700435"]],
    ["항정살500g.lafx"],
  )
  await writeFile(
    join(fixture.labelFolder, "항정살500g.lafx"),
    makeLafxTestFixture("소비기한:제조일로부터 6개월"),
  )
  const sourceHashes = await fixture.sourceHashes()
  const { gateway, lookups } = createFixtureGateway({ "912009700435": "2025-03-16" })

  try {
    // When
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-001",
      },
      { meatWatch: gateway },
    )

    // Then
    expect(result).toMatchObject({
      historySources: [],
      failedFiles: [
        {
          reason: "editable_fields_not_unique",
          relativePath: "항정살500g.lafx",
        },
      ],
      modifiedFiles: [],
      ok: true,
      replacementList: [],
    })
    expect(lookups).toEqual(["912009700435"])
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
    expect(await fixture.sourceHashes()).toEqual(sourceHashes)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("individual_session_rejects_a_label_outside_the_configured_root", async () => {
  const fixture = await createSessionFixture(
    [["수입 돼지고기", "항정살", "칠레산", "912009700435"]],
    ["항정살500g.lafx"],
  )
  const outsidePath = join(fixture.root, "outside.lafx")
  await writeFile(outsidePath, makeLafxTestFixture("outside"))
  const { gateway } = createFixtureGateway({ "912009700435": "2025-05-01" })

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        selection: { kind: "individual", labelPath: outsidePath },
        sessionId: "session-outside",
      },
      { meatWatch: gateway },
    )

    expect(result).toEqual({ ok: false, error: { kind: "individual_label_not_in_folder" } })
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("bulk_session_rejects_an_exclusion_outside_the_scanned_folder", async () => {
  const fixture = await createSessionFixture([], ["냉장/꽃등심500g.lafx"])
  const { gateway } = createFixtureGateway({ "951089200145": "2025-05-01" })

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: join(fixture.root, "missing.xlsx"),
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        selection: { excludedRelativePaths: ["../outside.lafx"], kind: "bulk" },
        sessionId: "session-invalid-exclusion",
      },
      { meatWatch: gateway },
    )

    expect(result).toEqual({ ok: false, error: { kind: "excluded_label_not_in_folder" } })
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("bulk_session_rejects_labels_added_after_the_operator_reviewed_the_list", async () => {
  const fixture = await createSessionFixture([], ["냉장/꽃등심500g.lafx", "냉장/새라벨500g.lafx"])
  const { gateway, lookups } = createFixtureGateway({ "951089200145": "2025-05-01" })

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: join(fixture.root, "missing.xlsx"),
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        selection: {
          excludedRelativePaths: [],
          kind: "bulk",
          listedRelativePaths: ["냉장/꽃등심500g.lafx"],
        },
        sessionId: "session-label-inventory-drift",
      },
      { meatWatch: gateway },
    )

    expect(result).toEqual({ ok: false, error: { kind: "label_inventory_changed" } })
    expect(lookups).toEqual([])
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("bulk_session_preserves_inventory_drift_when_a_label_is_added_during_lookup", async () => {
  const fixture = await createSessionFixture(
    [["수입 소고기", "꽃등심", "호주산", "951089200145"]],
    ["꽃등심500g.lafx"],
  )
  const { gateway } = createFixtureGateway({ "951089200145": "2025-05-01" }, async () => {
    await writeFile(join(fixture.labelFolder, "새라벨500g.lafx"), makeEditableLafxTestFixture())
  })

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        selection: {
          excludedRelativePaths: [],
          kind: "bulk",
          listedRelativePaths: ["꽃등심500g.lafx"],
        },
        sessionId: "session-mid-run-label-drift",
      },
      { meatWatch: gateway },
    )

    expect(result).toEqual({ ok: false, error: { kind: "label_inventory_changed" } })
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("session_keeps_tied_verified_histories_globally_fail_closed_until_choice", async () => {
  const fixture = await createSessionFixture(
    [
      ["수입 돼지고기", "항정살", "칠레산", "912009700435"],
      ["수입 돼지고기", "항정살", "칠레산", "912009700436"],
    ],
    ["항정살500g.lafx"],
  )
  const { gateway, lookups } = createFixtureGateway({
    "912009700435": "2025-05-01",
    "912009700436": "2025-05-01",
  })
  const sourceHashes = await fixture.sourceHashes()

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-ambiguous",
      },
      { meatWatch: gateway },
    )

    expect(result).toEqual({
      error: {
        kind: "history_choice_required",
        items: [
          {
            relativePath: "항정살500g.lafx",
            productMappingKey: "수입돼지고기\u0000항정살\u0000칠레산",
            candidateHistoryNumbers: ["912009700435", "912009700436"],
            options: [
              {
                historyNumber: "912009700435",
                slaughterStartDate: "2025-05-01",
                slaughterEndDate: null,
              },
              {
                historyNumber: "912009700436",
                slaughterStartDate: "2025-05-01",
                slaughterEndDate: null,
              },
            ],
          },
        ],
      },
      ok: false,
    })
    expect(lookups).toEqual(["912009700435", "912009700436"])
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
    expect(await fixture.sourceHashes()).toEqual(sourceHashes)
  } finally {
    await removeSessionFixture(fixture)
  }
})
