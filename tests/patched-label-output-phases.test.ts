import { describe, expect, test } from "bun:test"
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { classifyExpiry } from "../src/expiry-policy.ts"
import { parseInventoryTable } from "../src/inventory-table.ts"
import type { LabelFile } from "../src/label-inventory.ts"
import { scanLabelFolder } from "../src/label-inventory.ts"
import { matchLabelsToInventory } from "../src/label-matching.ts"
import type { LabelPatch } from "../src/label-patch.ts"
import { writePatchedLabelDirectory } from "../src/patched-label-output.ts"
import type { OutputPhaseEvent } from "../src/patched-label-output-contract.ts"
import { makeEditableLafxTestFixture } from "./lafx-test-fixture.ts"

type PhaseFixture = {
  readonly labelRoot: string
  readonly labels: readonly LabelFile[]
  readonly outputDate: Temporal.PlainDate
  readonly outputDirectory: string
  readonly patches: readonly LabelPatch[]
  readonly root: string
}

function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  )
}

async function createPhaseFixture(): Promise<PhaseFixture> {
  const root = await mkdtemp(join(tmpdir(), "kindmeat-output-phases-"))
  const labelRoot = join(root, "labels")
  const outputDirectory = join(root, "output")
  await mkdir(join(labelRoot, "돼지고기"), { recursive: true })
  await writeFile(
    join(labelRoot, "돼지고기", "수입삼겹살(구이용)500g.lafx"),
    makeEditableLafxTestFixture(),
  )
  const inventory = parseInventoryTable([
    ["품목", "상품명", "원산지", "이력번호"],
    ["수입 돼지고기", "수입삼겹살", "독일", "915047900063"],
  ])
  if (!inventory.ok) throw new Error(JSON.stringify(inventory.error))
  const scanned = await scanLabelFolder(labelRoot)
  if (!scanned.ok) throw new Error(JSON.stringify(scanned.error))
  const matching = matchLabelsToInventory(scanned.labels, inventory.rows)
  if (!matching.ok) throw new Error(JSON.stringify(matching.error))
  const manufacturingDate = Temporal.PlainDate.from("2026-09-01")
  const expiry = classifyExpiry({
    manufacturingDate,
    printedDuration: { unit: "months", value: 6 },
    slaughterStartDate: Temporal.PlainDate.from("2025-05-01"),
  })
  const patches: readonly LabelPatch[] = matching.matches.map((match) => ({
    label: match.label,
    values: {
      historyNumber: String(match.inventory.historyNumber),
      kind: "history_and_dates",
      manufacturingDate,
      practicalExpiry: expiry.practicalExpiry,
    },
  }))
  return {
    labelRoot,
    labels: scanned.labels,
    outputDate: manufacturingDate,
    outputDirectory,
    patches,
    root,
  }
}

function runOutput(
  fixture: PhaseFixture,
  sessionId: string,
  observeOutputPhase: (event: OutputPhaseEvent) => Promise<void>,
) {
  return writePatchedLabelDirectory({
    labels: fixture.labels,
    observeOutputPhase,
    outputDate: fixture.outputDate,
    outputDirectory: fixture.outputDirectory,
    patches: fixture.patches,
    sessionId,
    sourceRootPath: fixture.labelRoot,
  })
}

describe("patched label output publication phases", () => {
  test("emits_prepared_before_the_swap_and_published_after_it", async () => {
    // Given
    const fixture = await createPhaseFixture()
    const phases: string[] = []
    const currentExistedAtPhase: Record<string, boolean> = {}
    try {
      // When
      const result = await runOutput(fixture, "phase-first", async (event) => {
        phases.push(event.phase)
        currentExistedAtPhase[event.phase] = await exists(
          join(fixture.outputDirectory, "이력번호(라벨지)_26.09.01"),
        )
      })

      // Then
      if (!result.ok) throw new Error(JSON.stringify(result.error))
      expect(phases).toEqual(["prepared", "published"])
      expect(currentExistedAtPhase["prepared"]).toBe(false)
      expect(currentExistedAtPhase["published"]).toBe(true)
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("emits_archived_after_published_when_a_previous_output_is_archived", async () => {
    // Given
    const fixture = await createPhaseFixture()
    try {
      const first = await runOutput(fixture, "phase-a", async () => undefined)
      if (!first.ok) throw new Error(JSON.stringify(first.error))
      const phases: string[] = []

      // When
      const second = await runOutput(fixture, "phase-b", async (event) => {
        phases.push(event.phase)
      })

      // Then
      if (!second.ok) throw new Error(JSON.stringify(second.error))
      expect(second.archivedCount).toBeGreaterThan(0)
      expect(phases).toEqual(["prepared", "published", "archived"])
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("blocks_publication_and_leaves_no_output_when_the_prepared_observer_fails", async () => {
    // Given
    const fixture = await createPhaseFixture()
    const sourceBytesBefore = await readFile(
      join(fixture.labelRoot, "돼지고기", "수입삼겹살(구이용)500g.lafx"),
    )
    try {
      // When
      const result = await runOutput(fixture, "phase-block", async (event) => {
        if (event.phase === "prepared") throw new Error("ledger refused the prepared phase")
      })

      // Then
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.error).toEqual({ kind: "publication_journal_failed", phase: "prepared" })
      expect(await exists(join(fixture.outputDirectory, "이력번호(라벨지)_26.09.01"))).toBe(false)
      expect(await readdir(fixture.outputDirectory)).toEqual([])
      expect(
        await readFile(join(fixture.labelRoot, "돼지고기", "수입삼겹살(구이용)500g.lafx")),
      ).toEqual(sourceBytesBefore)
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })

  test("rolls_back_to_the_previous_output_when_the_published_observer_fails", async () => {
    // Given
    const fixture = await createPhaseFixture()
    try {
      const first = await runOutput(fixture, "phase-keep", async () => undefined)
      if (!first.ok) throw new Error(JSON.stringify(first.error))
      const currentPath = join(fixture.outputDirectory, "이력번호(라벨지)_26.09.01")
      const publishedBytes = await readFile(
        join(currentPath, "돼지고기", "수입삼겹살(구이용)500g.lafx"),
      )
      const phases: string[] = []

      // When
      const result = await runOutput(fixture, "phase-fail", async (event) => {
        phases.push(event.phase)
        if (event.phase === "published") throw new Error("ledger refused the published phase")
      })

      // Then
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.error).toEqual({ kind: "publication_journal_failed", phase: "published" })
      expect(phases).toEqual(["prepared", "published", "rolled_back"])
      expect(await readFile(join(currentPath, "돼지고기", "수입삼겹살(구이용)500g.lafx"))).toEqual(
        publishedBytes,
      )
    } finally {
      await rm(fixture.root, { force: true, recursive: true })
    }
  })
})
