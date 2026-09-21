import { expect, test } from "bun:test"
import { Temporal } from "@js-temporal/polyfill"
import { runValidationSession } from "../src/validation-session.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
} from "./session-test-support.ts"

test("blank workbook still respects the current workspace's explicit product link", async () => {
  // Given
  const relativePath = "돼지고기/꽃삼겹살500g.lafx"
  const fixture = await createSessionFixture([], [relativePath])
  const { gateway, lookups } = createFixtureGateway({ "951089200145": "2026-08-01" })
  try {
    // When
    const result = await runValidationSession(
      {
        ...fixture,
        inventoryWorkbook: "",
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        sessionId: "blank-binding",
      },
      {
        meatWatch: gateway,
        workspaceId: "selected",
        mappingBindings: [
          {
            workspaceId: "selected",
            mode: "explicit_product_link",
            label: { relativePath, partName: "꽃삼겹살", species: "pork" },
            target: { category: "수입 돼지고기", productName: "수입삼겹살", origin: "독일" },
          },
        ],
      },
    )
    // Then
    expect(result).toMatchObject({ ok: false, error: { kind: "mapping_required" } })
    expect(lookups).toEqual([])
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("verified plan can publish through an injected same-folder publisher", async () => {
  // Given
  const relativePath = "돼지고기/수입삼겹살500g.lafx"
  const fixture = await createSessionFixture([], [relativePath])
  const { gateway } = createFixtureGateway({ "951089200145": "2026-08-01" })
  let receivedPaths: readonly string[] = []
  try {
    // When
    const result = await runValidationSession(
      {
        ...fixture,
        inventoryWorkbook: "",
        outputDirectory: fixture.labelFolder,
        manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
        sessionId: "managed",
      },
      {
        meatWatch: gateway,
        publishVerifiedPlan: async (plan) => {
          receivedPaths = plan.patches.map((patch) => patch.label.relativePath)
          return {
            ok: true,
            currentPath: fixture.labelFolder,
            archivedPath: null,
            archivedCount: 0,
            copiedCount: 0,
            editedCount: 1,
            modifiedFiles: receivedPaths,
            failedFiles: [],
          }
        },
      },
    )
    // Then
    expect(receivedPaths).toEqual([relativePath])
    expect(result).toMatchObject({ ok: true, output: { currentPath: fixture.labelFolder } })
  } finally {
    await removeSessionFixture(fixture)
  }
})
