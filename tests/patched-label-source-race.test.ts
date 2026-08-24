import { describe, expect, test } from "bun:test"
import * as fsPromises from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { runValidationSession } from "../src/validation-session.ts"
import { makeEditableLafxTestFixture } from "./lafx-test-fixture.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
} from "./session-test-support.ts"

function createSourceVerificationGate(): {
  readonly beforeSourceVerification: () => Promise<void>
  readonly continueVerification: () => void
  readonly started: Promise<void>
} {
  const started = Promise.withResolvers<void>()
  const continueVerification = Promise.withResolvers<void>()

  return {
    beforeSourceVerification: async () => {
      started.resolve()
      await continueVerification.promise
    },
    continueVerification: continueVerification.resolve,
    started: started.promise,
  }
}

describe("patched label source integrity", () => {
  test("source_change_during_preparation_blocks_publication", async () => {
    // Given
    const historyNumber = "951089200145"
    const labels = ["돼지고기/항정살500g.lafx", "돼지고기/삼겹살500g.lafx"]
    const fixture = await createSessionFixture(
      [
        ["돼지고기", "항정살", "국내산", historyNumber],
        ["돼지고기", "삼겹살", "국내산", historyNumber],
      ],
      labels,
      historyNumber,
    )
    const preparedLabelPath = join(fixture.labelFolder, labels[1] ?? "")
    const gate = createSourceVerificationGate()

    try {
      const validation = runValidationSession(
        {
          archiveDirectory: join(fixture.root, "archive"),
          inventoryWorkbook: fixture.inventoryWorkbook,
          labelFolder: fixture.labelFolder,
          manufacturingDate: Temporal.PlainDate.from("2026-08-24"),
          outputDirectory: fixture.outputDirectory,
          sessionId: "source-race",
        },
        {
          beforePublicationSourceVerification: gate.beforeSourceVerification,
          meatWatch: createFixtureGateway({ [historyNumber]: "2026-08-01" }).gateway,
        },
      )
      await gate.started
      await fsPromises.writeFile(preparedLabelPath, makeEditableLafxTestFixture("951089200146"))
      gate.continueVerification()

      // When
      const result = await validation

      // Then
      expect(result).toEqual({
        ok: false,
        error: { kind: "source_changed", source: "labels" },
      })
    } finally {
      gate.continueVerification()
      await removeSessionFixture(fixture)
    }
  })

  test("inventory_change_during_preparation_blocks_publication", async () => {
    // Given
    const historyNumber = "951089200145"
    const labels = ["돼지고기/항정살500g.lafx", "돼지고기/삼겹살500g.lafx"]
    const fixture = await createSessionFixture(
      [
        ["돼지고기", "항정살", "국내산", historyNumber],
        ["돼지고기", "삼겹살", "국내산", historyNumber],
      ],
      labels,
      historyNumber,
    )
    const gate = createSourceVerificationGate()

    try {
      const validation = runValidationSession(
        {
          archiveDirectory: join(fixture.root, "archive"),
          inventoryWorkbook: fixture.inventoryWorkbook,
          labelFolder: fixture.labelFolder,
          manufacturingDate: Temporal.PlainDate.from("2026-08-24"),
          outputDirectory: fixture.outputDirectory,
          sessionId: "workbook-race",
        },
        {
          beforePublicationSourceVerification: gate.beforeSourceVerification,
          meatWatch: createFixtureGateway({ [historyNumber]: "2026-08-01" }).gateway,
        },
      )
      await gate.started
      await fsPromises.writeFile(fixture.inventoryWorkbook, "changed during preparation")
      gate.continueVerification()

      // When
      const result = await validation

      // Then
      expect(result).toEqual({
        ok: false,
        error: { kind: "source_changed", source: "inventory_workbook" },
      })
    } finally {
      gate.continueVerification()
      await removeSessionFixture(fixture)
    }
  })

  test("temporary_label_change_before_publication_blocks_the_swap", async () => {
    const historyNumber = "951089200145"
    const labels = ["돼지고기/항정살500g.lafx", "돼지고기/삼겹살500g.lafx"]
    const fixture = await createSessionFixture(
      [
        ["돼지고기", "항정살", "국내산", historyNumber],
        ["돼지고기", "삼겹살", "국내산", historyNumber],
      ],
      labels,
      historyNumber,
    )
    const gate = createSourceVerificationGate()

    try {
      const session = runValidationSession(
        {
          archiveDirectory: join(fixture.root, "archive"),
          inventoryWorkbook: fixture.inventoryWorkbook,
          labelFolder: fixture.labelFolder,
          manufacturingDate: Temporal.PlainDate.from("2026-08-24"),
          outputDirectory: fixture.outputDirectory,
          sessionId: "temporary-label-race",
        },
        {
          beforePublicationSourceVerification: async () => {
            const entries = await fsPromises.readdir(fixture.outputDirectory)
            const temporaryName = entries.find((entry) => entry.endsWith(".tmp"))
            if (temporaryName === undefined) {
              throw new Error("Expected temporary output directory")
            }
            await fsPromises.writeFile(
              join(fixture.outputDirectory, temporaryName, labels[0] ?? ""),
              makeEditableLafxTestFixture("951089200146"),
            )
            await gate.beforeSourceVerification()
          },
          meatWatch: createFixtureGateway({ [historyNumber]: "2026-08-01" }).gateway,
        },
      )
      await gate.started
      gate.continueVerification()
      const result = await session

      expect(result.ok).toBe(false)
      if (result.ok) {
        throw new Error("Expected temporary output mutation to block publication")
      }
      expect(result.error.kind).toBe("output_failed")
    } finally {
      gate.continueVerification()
      await removeSessionFixture(fixture)
    }
  })

  test("temporary_non_label_file_before_publication_blocks_the_swap", async () => {
    const historyNumber = "951089200145"
    const labels = ["돼지고기/항정살500g.lafx", "돼지고기/삼겹살500g.lafx"]
    const fixture = await createSessionFixture(
      [
        ["돼지고기", "항정살", "국내산", historyNumber],
        ["돼지고기", "삼겹살", "국내산", historyNumber],
      ],
      labels,
      historyNumber,
    )

    try {
      const result = await runValidationSession(
        {
          archiveDirectory: join(fixture.root, "archive"),
          inventoryWorkbook: fixture.inventoryWorkbook,
          labelFolder: fixture.labelFolder,
          manufacturingDate: Temporal.PlainDate.from("2026-08-24"),
          outputDirectory: fixture.outputDirectory,
          sessionId: "temporary-extra-file",
        },
        {
          beforePublicationSourceVerification: async () => {
            const entries = await fsPromises.readdir(fixture.outputDirectory)
            const temporaryName = entries.find((entry) => entry.endsWith(".tmp"))
            if (temporaryName === undefined) {
              throw new Error("Expected temporary output directory")
            }
            await fsPromises.writeFile(
              join(fixture.outputDirectory, temporaryName, "unexpected.exe"),
              "unexpected",
            )
          },
          meatWatch: createFixtureGateway({ [historyNumber]: "2026-08-01" }).gateway,
        },
      )

      expect(result.ok).toBe(false)
      if (result.ok) {
        throw new Error("Expected unexpected output file to block publication")
      }
      expect(result.error.kind).toBe("output_failed")
    } finally {
      await removeSessionFixture(fixture)
    }
  })
})
