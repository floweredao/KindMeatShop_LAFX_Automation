import { describe, expect, test } from "bun:test"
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
  createFailingGateway,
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
      error: { kind: "meatwatch_blocked", reason: "unconfigured" },
    })
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("standard_date_only_session_reports_an_unregistered_embedded_history", async () => {
  const relativePath = "꽃등심500g.lafx"
  const fixture = await createSessionFixture([], [relativePath], "900000000999")
  const { gateway, lookups } = createFixtureGateway({})

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-date-only-unknown-history",
      },
      { meatWatch: gateway },
    )

    expect(result).toMatchObject({
      dateOnlyLabels: [],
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
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("standard_date_only_session_reports_an_invalid_embedded_history", async () => {
  const relativePath = "꽃등심500g.lafx"
  const fixture = await createSessionFixture([], [relativePath], "invalid history")
  const { gateway, lookups } = createFixtureGateway({})

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-date-only-invalid-history",
      },
      { meatWatch: gateway },
    )

    expect(result).toMatchObject({
      dateOnlyLabels: [],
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
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("date_only_session_excludes_an_output_edit_failure_from_success_labels", async () => {
  const fixture = await createSessionFixture([], ["냉장/실패500g.lafx", "냉장/성공500g.lafx"])
  await writeFile(
    join(fixture.labelFolder, "냉장", "실패500g.lafx"),
    makeHistoryOnlyLafxTestFixture(),
  )
  const { gateway } = createFixtureGateway({ "951089200145": "2025-05-01" })

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: join(fixture.root, "missing.xlsx"),
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-date-only-partial-edit",
      },
      { meatWatch: gateway },
    )

    expect(result).toMatchObject({
      dateOnlyLabels: [
        {
          kind: "cold_storage",
          partName: "성공",
          relativePath: "냉장/성공500g.lafx",
        },
      ],
      failedFiles: [
        {
          reason: "editable_fields_not_unique",
          relativePath: "냉장/실패500g.lafx",
        },
      ],
      modifiedFiles: ["냉장/성공500g.lafx"],
      ok: true,
    })
  } finally {
    await removeSessionFixture(fixture)
  }
})

describe("session lookup failures", () => {
  const errors = [
    { kind: "malformed_response" },
    { kind: "timeout" },
    { kind: "network_failure" },
  ] as const

  for (const error of errors) {
    test(`session_aborts_when_api_${error.kind}`, async () => {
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
          { meatWatch: createFailingGateway(error) },
        )

        // Then
        expect(result).toEqual({
          ok: false,
          error: {
            cause: error,
            historyNumber: "912009700435",
            kind: "meatwatch_lookup_failed",
          },
        })
        expect(await outputExists(fixture.outputDirectory)).toBe(false)
      } finally {
        await removeSessionFixture(fixture)
      }
    })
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
    makeLafxTestFixture("수정 위치 없음"),
  )
  const { gateway } = createFixtureGateway({ "912009700435": "2025-03-16" })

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
      dateOnlyLabels: [],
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
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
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

test("session_keeps_ambiguous_inventory_mapping_globally_fail_closed", async () => {
  const fixture = await createSessionFixture(
    [
      ["수입 돼지고기", "항정살", "칠레산", "912009700435"],
      ["수입 돼지고기", "항정살", "칠레산", "912009700436"],
    ],
    ["항정살500g.lafx"],
  )
  const { gateway } = createFixtureGateway({})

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

    expect(result).toMatchObject({
      error: {
        cause: { kind: "ambiguous_product_mapping", relativePath: "항정살500g.lafx" },
        kind: "label_matching_failed",
      },
      ok: false,
    })
    expect(await outputExists(fixture.outputDirectory)).toBe(false)
  } finally {
    await removeSessionFixture(fixture)
  }
})
