// @vitest-environment node

import { readFile, realpath, stat } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { expect, test } from "vitest"
import { runDesktopValidation } from "../electron/validation-adapter.ts"
import { domesticPath, importedPath, selectionFixture } from "./provenance-selection-support.ts"

test("managed publication overwrites selected active filenames and preserves unselected bytes", async () => {
  // Given
  const fixture = await selectionFixture()
  const before = await readFile(join(fixture.settings.labelFolder, domesticPath))
  const unselected = await readFile(join(fixture.settings.labelFolder, importedPath))
  const unselectedIdentity = await stat(join(fixture.settings.labelFolder, importedPath), {
    bigint: true,
  })
  try {
    // When
    const result = await runDesktopValidation(fixture.settings, fixture.individual(), {
      historyGateway: fixture.gateway,
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      sessionId: "managed-validation",
      provenance: {
        currentRoot: null,
        ledger: fixture.ledger(),
        stagingParentPath: fixture.input().stagingParentPath,
      },
      managed: {
        dataRoot: join(fixture.fixture.root, "managed"),
        appStatePath: join(fixture.fixture.root, "app-state.json"),
      },
    })
    // Then
    expect(result.kind, JSON.stringify(result)).toBe("completed")
    expect(result).toMatchObject({
      kind: "completed",
      outputPath: await realpath(fixture.settings.labelFolder),
      modifiedFiles: [domesticPath],
    })
    expect(await readFile(join(fixture.settings.labelFolder, domesticPath))).not.toEqual(before)
    expect(await readFile(join(fixture.settings.labelFolder, importedPath))).toEqual(unselected)
    const afterIdentity = await stat(join(fixture.settings.labelFolder, importedPath), {
      bigint: true,
    })
    expect(afterIdentity.ino).toBe(unselectedIdentity.ino)
    expect(afterIdentity.mtimeNs).toBe(unselectedIdentity.mtimeNs)
    const workspace = fixture.ledger().getWorkspace(fixture.workspaceId)
    expect(workspace?.originalRoot).not.toBe(fixture.settings.labelFolder)
    if (workspace === null) throw new Error("Missing managed workspace")
    expect(await readFile(join(workspace.originalRoot, domesticPath))).toEqual(before)
    expect(fixture.knowledge(importedPath).latest).toBeNull()
  } finally {
    await fixture.cleanup()
  }
})

test("managed validation supports templates nested under the production user-data directory", async () => {
  // Given: main stores managed data inside the same user-data base supplied for legacy staging.
  const fixture = await selectionFixture()
  const userData = fixture.input().stagingParentPath
  try {
    // When
    const result = await runDesktopValidation(fixture.settings, fixture.individual(), {
      historyGateway: fixture.gateway,
      manufacturingDate: Temporal.PlainDate.from("2026-09-01"),
      sessionId: "managed-user-data",
      provenance: {
        currentRoot: null,
        ledger: fixture.ledger(),
        stagingParentPath: userData,
      },
      managed: {
        dataRoot: join(userData, "label-data"),
        appStatePath: join(userData, "app-state.json"),
      },
    })
    // Then
    expect(result).toMatchObject({
      kind: "completed",
      editedCount: 1,
      outputPath: await realpath(fixture.settings.labelFolder),
      modifiedFiles: [domesticPath],
    })
  } finally {
    await fixture.cleanup()
  }
})
