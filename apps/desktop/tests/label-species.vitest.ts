// @vitest-environment node

import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, expect, test } from "vitest"
import { makeEditableLafxWithProductTextFixture } from "../../../tests/lafx-test-fixture.ts"
import {
  domesticHistory,
  domesticPath,
  importedPath,
  selectionFixture,
} from "./provenance-selection-support.ts"

let setup: Awaited<ReturnType<typeof selectionFixture>> | undefined
afterEach(async () => {
  await setup?.cleanup()
  setup = undefined
})

test("selected species conflicts block before provider checks and history fallback", async () => {
  // Given
  setup = await selectionFixture()
  const s = setup
  await writeFile(
    join(s.fixture.labelFolder, domesticPath),
    makeEditableLafxWithProductTextFixture("제품명:돼지고기", domesticHistory),
  )

  // When
  const result = await s.run(s.individual())

  // Then
  expect(result).toMatchObject({ kind: "blocked", reason: "label_species_conflict" })
  expect(s.gateway.checkConnections).not.toHaveBeenCalled()
  expect(s.gateway.lookupSlaughterPeriod).not.toHaveBeenCalled()
})

test("an unselected species conflict does not expand the selected validation scope", async () => {
  // Given
  setup = await selectionFixture()
  const s = setup
  await writeFile(
    join(s.fixture.labelFolder, importedPath),
    makeEditableLafxWithProductTextFixture("제품명:돼지고기", domesticHistory),
  )

  // When
  const result = await s.run(s.individual())

  // Then
  expect(result).toMatchObject({ kind: "completed", modifiedFiles: [domesticPath] })
  expect(s.gateway.checkConnections.mock.calls).toEqual([[["mtrace_domestic"]]])
})

test("a cattle correction cannot be adopted for a pig label", async () => {
  // Given
  setup = await selectionFixture()
  const s = setup
  s.allowImport()

  // When
  const result = await s.run({
    ...s.individual(importedPath),
    historyCorrection: { historyNumber: domesticHistory, relativePath: importedPath },
  })

  // Then
  expect(result).toMatchObject({ kind: "blocked", reason: "label_species_conflict" })
  expect(s.gateway.checkConnections).not.toHaveBeenCalled()
  expect(s.gateway.lookupSlaughterPeriod).not.toHaveBeenCalled()
})
