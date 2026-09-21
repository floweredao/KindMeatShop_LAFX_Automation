// @vitest-environment node

import { join } from "node:path"
import { expect, test } from "vitest"
import { openProvenanceRun } from "../electron/provenance-validation-desktop.ts"
import { domesticPath, selectionFixture } from "./provenance-selection-support.ts"

test("provenance validates embedded history when no workbook is configured", async () => {
  // Given
  const fixture = await selectionFixture()
  try {
    const input = fixture.input()
    // When
    const prepared = await openProvenanceRun({
      ...input,
      settings: { ...input.settings, inventoryWorkbook: "" },
      selection: {
        kind: "individual",
        labelPath: join(fixture.settings.labelFolder, domesticPath),
      },
    })
    // Then
    expect(prepared.kind).toBe("ready")
    if (prepared.kind === "ready") {
      await prepared.session.settle({ kind: "failed" })
      await prepared.session.cleanup()
    }
  } finally {
    await fixture.cleanup()
  }
})
