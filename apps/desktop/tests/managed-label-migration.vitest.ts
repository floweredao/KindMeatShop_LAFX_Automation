// @vitest-environment node

import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { expect, test } from "vitest"
import { openManagedLabelStore } from "../electron/managed-label-store.ts"
import { domesticPath, selectionFixture } from "./provenance-selection-support.ts"

test.each(["original", "current"] as const)(
  "legacy migration rejects changed %s evidence before replacing any working file",
  async (source) => {
    // Given
    const fixture = await selectionFixture()
    try {
      expect((await fixture.run(fixture.individual())).kind).toBe("completed")
      const workspace = fixture.ledger().getWorkspace(fixture.workspaceId)
      if (workspace === null) throw new Error("Missing legacy workspace")
      const changedRoot = source === "original" ? workspace.originalRoot : workspace.currentRoot
      await writeFile(join(changedRoot, domesticPath), Buffer.from("changed legacy evidence"))
      const before = await readFile(join(fixture.settings.labelFolder, domesticPath))

      // When / Then
      await expect(
        openManagedLabelStore({
          activeRoot: fixture.settings.labelFolder,
          appStatePath: join(fixture.fixture.root, "app-state.json"),
          dataRoot: join(fixture.fixture.root, "managed"),
          ledger: fixture.ledger(),
        }),
      ).rejects.toMatchObject({ reason: `legacy_${source}_changed` })
      expect(await readFile(join(fixture.settings.labelFolder, domesticPath))).toEqual(before)
    } finally {
      await fixture.cleanup()
    }
  },
)
