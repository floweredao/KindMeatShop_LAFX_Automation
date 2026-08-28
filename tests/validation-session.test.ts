import { expect, test } from "bun:test"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { locateLafxEditableFields } from "../src/lafx-editable-fields.ts"
import {
  INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME,
  PATCHED_LABEL_DIRECTORY_NAME,
} from "../src/patched-label-output.ts"
import { runValidationSession } from "../src/validation-session.ts"
import {
  makeEditableLafxTestFixture,
  makeEditableLafxWithHistoryHeadingFixture,
} from "./lafx-test-fixture.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
} from "./session-test-support.ts"

async function editableValues(path: string) {
  const fields = locateLafxEditableFields(await readFile(path))
  if (fields === null) {
    throw new Error(`Expected editable fields in ${path}`)
  }
  return {
    historyNumber: fields.historyNumber.content.value,
    manufacturingDate: fields.manufacturingDate.content.value,
    practicalExpiry: fields.practicalExpiry.content.value,
  }
}

test("bulk_session_edits_matched_blank_unmatched_and_cold_labels_by_policy", async () => {
  const fixture = await createSessionFixture(
    [
      ["수입 돼지고기", "수입삼겹살", "독일", "915047900063"],
      ["수입 돼지고기", "가브리살", "칠레", null],
    ],
    [
      "돼지고기/수입삼겹살500g.lafx",
      "돼지고기/가브리살500g.lafx",
      "돼지고기/엑셀없는살500g.lafx",
      "냉장/냉장등심500g.lafx",
    ],
  )
  const { gateway, lookups } = createFixtureGateway({
    "915047900063": "2025-05-01",
    "951089200145": "2025-05-01",
  })
  const sourceHashes = await fixture.sourceHashes()
  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-mixed",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (result.ok && result.output?.currentPath !== null && result.output !== null) {
      expect(result.output.currentPath).toBe(
        join(fixture.outputDirectory, `${PATCHED_LABEL_DIRECTORY_NAME}_26.09.01`),
      )
      expect(result.modifiedFiles).toEqual([
        "냉장/냉장등심500g.lafx",
        "돼지고기/가브리살500g.lafx",
        "돼지고기/수입삼겹살500g.lafx",
        "돼지고기/엑셀없는살500g.lafx",
      ])
      expect(result.failedFiles).toEqual([])
      expect(result.dateOnlyLabels).toEqual([
        {
          kind: "cold_storage",
          partName: "냉장등심",
          relativePath: "냉장/냉장등심500g.lafx",
        },
        {
          kind: "missing_history_number",
          partName: "가브리살",
          relativePath: "돼지고기/가브리살500g.lafx",
          sourceRow: 3,
        },
        {
          kind: "not_in_inventory",
          partName: "엑셀없는살",
          relativePath: "돼지고기/엑셀없는살500g.lafx",
        },
      ])
      expect(
        await editableValues(join(result.output.currentPath, "돼지고기/수입삼겹살500g.lafx")),
      ).toEqual({
        historyNumber: "이력번호: 915047900063",
        manufacturingDate: "2026.09.01",
        practicalExpiry: "2027.03.01",
      })
      for (const relativePath of ["돼지고기/가브리살500g.lafx", "돼지고기/엑셀없는살500g.lafx"]) {
        expect(await editableValues(join(result.output.currentPath, relativePath))).toEqual({
          historyNumber: "이력번호: 951089200145",
          manufacturingDate: "2026.09.01",
          practicalExpiry: "2027.03.01",
        })
      }
      expect(
        await editableValues(join(result.output.currentPath, "냉장/냉장등심500g.lafx")),
      ).toEqual({
        historyNumber: "이력번호: 951089200145",
        manufacturingDate: "2026.09.01",
        practicalExpiry: "2026.09.07",
      })
    }
    expect(lookups).toEqual(["915047900063", "951089200145"])
    expect(await fixture.sourceHashes()).toEqual(sourceHashes)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("replacement_notice_uses_exact_days_and_writes_the_seven_day_early_expiry", async () => {
  const fixture = await createSessionFixture(
    [["수입 소고기", "갈비살", "미국산", "803003009023"]],
    ["갈비살500g.lafx"],
  )
  const { gateway } = createFixtureGateway({ "803003009023": "2024-11-01" })
  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-warning",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (result.ok && result.output?.currentPath !== null && result.output !== null) {
      expect(result.replacementList).toEqual([
        expect.objectContaining({
          daysRemaining: 61,
          historyNumber: "803003009023",
          message: "갈비살(803003009023), 최대 소비기한 61일 남음",
          severity: "warning",
        }),
      ])
      expect(
        await editableValues(join(result.output.currentPath, "갈비살500g.lafx")),
      ).toMatchObject({
        practicalExpiry: "2026.10.25",
      })
    }
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("expired_history_is_red_and_the_label_is_excluded_from_output", async () => {
  const fixture = await createSessionFixture(
    [["수입 소고기", "갈비살", "미국산", "803003009023"]],
    ["갈비살500g.lafx"],
  )
  const { gateway } = createFixtureGateway({ "803003009023": "2024-08-24" })
  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-expired",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.output).toBeNull()
      expect(result.modifiedFiles).toEqual([])
      expect(result.failedFiles).toEqual([
        { reason: "maximum_expiry_too_close", relativePath: "갈비살500g.lafx" },
      ])
      expect(result.replacementList).toEqual([
        expect.objectContaining({
          daysRemaining: -8,
          message: "갈비살(803003009023), 최대 소비기한 8일 지남",
          severity: "expired",
        }),
      ])
    }
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("actual_shop_beef_rib_name_uses_the_xlsx_history_instead_of_date_only_editing", async () => {
  const fixture = await createSessionFixture(
    [["수입 소고기", "미국산 갈비살", "미국산", "803003009023"]],
    ["소고기/미국산소갈비살(미국산)500g.lafx"],
  )
  const { gateway, lookups } = createFixtureGateway({ "803003009023": "2025-06-09" })
  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-08-11"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-actual-beef-rib-name",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (result.ok && result.output !== null && result.output.currentPath !== null) {
      expect(result.dateOnlyLabels).toEqual([])
      expect(result.failedFiles).toEqual([])
      expect(result.modifiedFiles).toEqual(["소고기/미국산소갈비살(미국산)500g.lafx"])
      expect(lookups).toEqual(["803003009023"])
      expect(
        await editableValues(
          join(result.output.currentPath, "소고기/미국산소갈비살(미국산)500g.lafx"),
        ),
      ).toEqual({
        historyNumber: "이력번호: 803003009023",
        manufacturingDate: "2026.08.11",
        practicalExpiry: "2027.02.11",
      })
    }
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("maximum_expiry_today_is_a_zero_day_warning_not_a_past_due_alert", async () => {
  const fixture = await createSessionFixture(
    [["수입 소고기", "갈비살", "미국산", "803003009023"]],
    ["갈비살500g.lafx"],
  )
  const { gateway } = createFixtureGateway({ "803003009023": "2024-09-01" })
  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-due-today",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.output).toBeNull()
      expect(result.replacementList).toEqual([
        expect.objectContaining({
          daysRemaining: 0,
          message: "갈비살(803003009023), 최대 소비기한 0일 남음",
          severity: "warning",
        }),
      ])
    }
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("cold_only_session_validates_embedded_history_without_xlsx", async () => {
  const embeddedHistoryNumber = "130000000001"
  const fixture = await createSessionFixture([], ["냉장/꽃등심500g.lafx"], embeddedHistoryNumber)
  const { gateway, lookups } = createFixtureGateway({
    [embeddedHistoryNumber]: "2025-05-01",
  })
  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: join(fixture.root, "missing.xlsx"),
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-cold-only",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (result.ok && result.output?.currentPath !== null && result.output !== null) {
      expect(result.modifiedFiles).toEqual(["냉장/꽃등심500g.lafx"])
      expect(result.replacementList).toEqual([])
      expect(result.dateOnlyLabels).toEqual([
        {
          kind: "cold_storage",
          partName: "꽃등심",
          relativePath: "냉장/꽃등심500g.lafx",
        },
      ])
      expect(lookups).toEqual([embeddedHistoryNumber])
      expect(await editableValues(join(result.output.currentPath, "냉장/꽃등심500g.lafx"))).toEqual(
        {
          historyNumber: `이력번호: ${embeddedHistoryNumber}`,
          manufacturingDate: "2026.09.01",
          practicalExpiry: "2026.09.07",
        },
      )
    }
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("cold_label_ignores_matching_workbook_and_uses_embedded_history", async () => {
  const embeddedHistoryNumber = "130000000001"
  const workbookHistoryNumber = "951089200145"
  const relativePath = "냉장/꽃등심500g.lafx"
  const fixture = await createSessionFixture(
    [["돼지고기", "꽃등심", "국내산", workbookHistoryNumber]],
    [relativePath],
    embeddedHistoryNumber,
  )
  const { gateway, lookups } = createFixtureGateway({
    [embeddedHistoryNumber]: "2025-05-01",
    [workbookHistoryNumber]: "2025-05-01",
  })

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-cold-workbook-match",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (!result.ok || result.output === null || result.output.currentPath === null) {
      throw new Error("Expected the matched refrigerated label to be published")
    }
    expect(result.dateOnlyLabels).toEqual([
      {
        kind: "cold_storage",
        partName: "꽃등심",
        relativePath,
      },
    ])
    expect(lookups).toEqual([embeddedHistoryNumber])
    expect(await editableValues(join(result.output.currentPath, relativePath))).toEqual({
      historyNumber: `이력번호: ${embeddedHistoryNumber}`,
      manufacturingDate: "2026.09.01",
      practicalExpiry: "2026.09.07",
    })
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("cold_australian_forequarter_uses_embedded_history_without_xlsx", async () => {
  const embeddedHistoryNumber = "130000000001"
  const relativePath = "냉장/호주 앞다리살500g.lafx"
  const fixture = await createSessionFixture([], [relativePath], embeddedHistoryNumber)
  const { gateway, lookups } = createFixtureGateway({
    [embeddedHistoryNumber]: "2025-05-01",
  })

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: join(fixture.root, "missing.xlsx"),
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-cold-australian-forequarter",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (!result.ok || result.output === null || result.output.currentPath === null) {
      throw new Error("Expected the refrigerated forequarter label to be published")
    }
    expect(result.dateOnlyLabels).toEqual([
      {
        kind: "cold_storage",
        partName: "호주 앞다리살",
        relativePath,
      },
    ])
    expect(lookups).toEqual([embeddedHistoryNumber])
    expect(await editableValues(join(result.output.currentPath, relativePath))).toEqual({
      historyNumber: `이력번호: ${embeddedHistoryNumber}`,
      manufacturingDate: "2026.09.01",
      practicalExpiry: "2026.09.07",
    })
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("cold_legacy_history_heading_is_looked_up_before_date_editing", async () => {
  const relativePath = "돼지고기/냉장/돈갈비1kg(구이용).lafx"
  const historyNumber = "951089200145"
  const fixture = await createSessionFixture([], [relativePath])
  const { gateway, lookups } = createFixtureGateway({ [historyNumber]: "2025-05-01" })

  try {
    await writeFile(
      join(fixture.labelFolder, relativePath),
      makeEditableLafxWithHistoryHeadingFixture("이력번호(묶음번호)", historyNumber),
    )

    const result = await runValidationSession(
      {
        inventoryWorkbook: join(fixture.root, "missing.xlsx"),
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-cold-legacy-history-heading",
      },
      { meatWatch: gateway },
    )

    if (!result.ok) {
      throw new Error(
        `Expected refrigerated label success, received ${JSON.stringify(result.error)}`,
      )
    }
    expect(result.modifiedFiles).toEqual([relativePath])
    expect(result.dateOnlyLabels).toEqual([
      {
        kind: "cold_storage",
        partName: "돈갈비",
        relativePath,
      },
    ])
    expect(lookups).toEqual([historyNumber])
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("cold_session_rejects_invalid_embedded_history", async () => {
  const validLabel = "냉장/꽃등심500g.lafx"
  const invalidLabel = "냉장/안심500g.lafx"
  const fixture = await createSessionFixture([], [validLabel, invalidLabel])
  await Bun.write(
    join(fixture.labelFolder, invalidLabel),
    makeEditableLafxTestFixture("invalid history"),
  )
  const { gateway, lookups } = createFixtureGateway({ "951089200145": "2025-05-01" })

  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: join(fixture.root, "missing.xlsx"),
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        sessionId: "session-mixed-date-only-history",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (!result.ok || result.output === null || result.output.currentPath === null) {
      throw new Error("Expected the valid label to be published")
    }
    expect(result.modifiedFiles).toEqual([validLabel])
    expect(result.failedFiles).toEqual([
      { reason: "invalid_history_number", relativePath: invalidLabel },
    ])
    expect(
      await readFile(join(result.output.currentPath, invalidLabel)).then(
        () => true,
        () => false,
      ),
    ).toBe(false)
    expect(lookups).toEqual(["951089200145"])
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("individual_session_edits_only_the_selected_label_in_a_separate_output", async () => {
  const fixture = await createSessionFixture(
    [["돼지고기", "항정살", "국내산", "915047900063"]],
    ["항정살(구이용)500g.lafx", "항정살(수육용)500g.lafx"],
  )
  const { gateway } = createFixtureGateway({ "915047900063": "2025-05-01" })
  const selectedPath = join(fixture.labelFolder, "항정살(수육용)500g.lafx")
  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        selection: { kind: "individual", labelPath: selectedPath },
        sessionId: "session-individual",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (result.ok && result.output?.currentPath !== null && result.output !== null) {
      expect(result.output.currentPath).toBe(
        join(fixture.outputDirectory, `${INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME}_26.09.01`),
      )
      expect(result.modifiedFiles).toEqual(["항정살(수육용)500g.lafx"])
      expect(
        await readFile(join(result.output.currentPath, "항정살(수육용)500g.lafx")),
      ).not.toEqual(await readFile(selectedPath))
      expect(
        await readFile(join(result.output.currentPath, "항정살(구이용)500g.lafx")).then(
          () => true,
          () => false,
        ),
      ).toBe(false)
    }
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("bulk_session_omits_operator_excluded_labels_from_output", async () => {
  const fixture = await createSessionFixture(
    [["돼지고기", "항정살", "국내산", "915047900063"]],
    ["항정살(구이용)500g.lafx", "항정살(수육용)500g.lafx"],
  )
  const { gateway } = createFixtureGateway({ "915047900063": "2025-05-01" })
  const excludedRelativePath = "항정살(구이용)500g.lafx"
  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: fixture.inventoryWorkbook,
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        selection: { excludedRelativePaths: [excludedRelativePath], kind: "bulk" },
        sessionId: "session-bulk-exclusion",
      },
      { meatWatch: gateway },
    )

    expect(result.ok).toBe(true)
    if (result.ok && result.output !== null && result.output.currentPath !== null) {
      expect(result.modifiedFiles).toEqual(["항정살(수육용)500g.lafx"])
      expect(
        await readFile(join(result.output.currentPath, excludedRelativePath)).then(
          () => true,
          () => false,
        ),
      ).toBe(false)
    }
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("bulk_session_can_exclude_every_label_without_lookup_or_output", async () => {
  const fixture = await createSessionFixture([], ["냉장/꽃등심500g.lafx"])
  const { gateway, lookups } = createFixtureGateway({})
  const sourceHashes = await fixture.sourceHashes()
  try {
    const result = await runValidationSession(
      {
        inventoryWorkbook: join(fixture.root, "missing.xlsx"),
        labelFolder: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        outputDirectory: fixture.outputDirectory,
        selection: { excludedRelativePaths: ["냉장/꽃등심500g.lafx"], kind: "bulk" },
        sessionId: "session-bulk-exclude-all",
      },
      { meatWatch: gateway },
    )

    expect(result).toMatchObject({
      dateOnlyLabels: [],
      modifiedFiles: [],
      ok: true,
      output: null,
    })
    expect(lookups).toEqual([])
    expect(await fixture.sourceHashes()).toEqual(sourceHashes)
  } finally {
    await removeSessionFixture(fixture)
  }
})
