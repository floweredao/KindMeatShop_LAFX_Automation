// @vitest-environment node
import { createHash } from "node:crypto"
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { afterEach, expect, test } from "vitest"
import { scanLabelFolder } from "../../../src/label-inventory.ts"
import { createLabelSourceOverlay } from "../../../src/label-source-overlay.ts"
import { readDailyManifest, workspacePublicationPaths } from "../../../src/patched-label-daily.ts"
import { writePatchedLabelDirectory } from "../../../src/patched-label-output.ts"
import { makeEditableLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import { openProvenanceLedger, type ProvenanceLedger } from "../electron/provenance-ledger.ts"
import { recoverProvenanceDailyPublication } from "../electron/provenance-publication-recovery.ts"
import { labelKeyFor, workspaceIdFor } from "../electron/provenance-validation-observations.ts"
import {
  createPublicationObserver,
  createSettlement,
} from "../electron/provenance-validation-session.ts"
import {
  enrollWorkspace,
  resolveProvenanceRootIdentity as resolveRootIdentity,
  resolveWorkspace,
} from "../electron/provenance-validation-workspace.ts"
import { migrateProvenanceWorkspace } from "../electron/provenance-workspace-migration.ts"

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "provenance-daily-"))
  const staging = join(root, "staging")
  await mkdir(staging)
  const databasePath = join(root, "ledger.sqlite")
  const opened = await openProvenanceLedger({ databasePath })
  if (opened.kind !== "ready") throw new Error(opened.kind)
  let ledger: ProvenanceLedger = opened.ledger
  cleanups.push(async () => {
    ledger.close()
    await rm(root, { recursive: true, force: true })
  })
  const originals = new Map<string, string>()
  for (const workspace of ["A", "B"]) {
    const folder = join(root, workspace)
    await mkdir(folder)
    originals.set(workspace, folder)
    for (const path of ["a.lafx", "b.lafx"])
      await writeFile(join(folder, path), makeEditableLafxTestFixture())
  }
  let sequence = 0
  const run = async (
    workspace: string,
    selected: string[],
    day = "2026-09-13",
    excluded: string[] = [],
    failCommit = false,
  ) => {
    const originalRoot = originals.get(workspace)
    if (originalRoot === undefined) throw new Error("Unknown workspace")
    const workspaceId = workspaceIdFor(await realpath(originalRoot))
    const paths = workspacePublicationPaths({
      workspaceId,
      outputDirectory: join(root, "output"),
      archiveDirectory: join(root, "archives"),
    })
    const resolved = await resolveWorkspace(ledger, {
      originalRoot,
      currentRoot: null,
      outputRoot: paths.outputDirectory,
      stagingParentPath: staging,
    })
    if (!resolved.ok) throw new Error(resolved.reason)
    enrollWorkspace(ledger, resolved.value, paths.outputDirectory)
    const created = await createLabelSourceOverlay({
      original: resolved.value.original,
      ...(resolved.value.current === null ? {} : { current: resolved.value.current }),
      allowCurrentInsideOutputRoot: true,
      outputRootPaths: [paths.outputDirectory],
      stagingParentPath: staging,
      resolveRootIdentity,
    })
    if (!created.ok) throw new Error(JSON.stringify(created.error))
    const overlay = created.overlay
    try {
      const scan = await scanLabelFolder(overlay.stagingRootPath)
      if (!scan.ok) throw new Error("scan")
      const baseline = ledger.getActiveBaseline(workspaceId)
      const known = new Set([
        ...selected,
        ...(baseline?.observations
          .filter((x) => x.role === "field_current")
          .map((x) => x.relativePath) ?? []),
      ])
      const runId = `run-${++sequence}`
      ledger.beginRun({ id: runId, workspaceId, parentRunId: baseline?.run.id ?? null })
      const observations = []
      for (const label of scan.labels) {
        const original = await readFile(join(originalRoot, label.relativePath))
        const common = {
          labelKey: labelKeyFor(label.relativePath),
          relativePath: label.relativePath,
          productMappingKey: "product",
          structuralFingerprint: "structure",
          historyNumber: "951089200145",
        }
        observations.push({
          ...common,
          role: "original",
          contentSha256: createHash("sha256").update(original).digest("hex"),
          byteLength: original.length,
        })
        if (known.has(label.relativePath))
          observations.push({
            ...common,
            role: "field_current",
            contentSha256: label.sha256,
            byteLength: label.size,
          })
      }
      ledger.recordObservations(runId, observations)
      const context = {
        ledger: failCommit
          ? {
              ...ledger,
              commitPublishedRun: () => {
                throw new Error("Injected ledger commit failure")
              },
            }
          : ledger,
        workspaceId,
        runId,
        overlay,
        absorptionAdoptionIds: [],
        pendingAdoptions: [],
      }
      const date = Temporal.PlainDate.from(day)
      const result = await writePatchedLabelDirectory({
        labels: scan.labels,
        sourceRootPath: overlay.stagingRootPath,
        outputDirectory: join(root, "output"),
        archiveDirectory: join(root, "archives"),
        sessionId: runId,
        outputDate: date,
        publication: {
          workspaceId,
          currentRoot: resolved.value.current?.rootPath ?? null,
          excludedRelativePaths: excluded,
        },
        patches: scan.labels
          .filter((x) => selected.includes(x.relativePath))
          .map((label) => ({
            label,
            values: {
              kind: "history_and_dates" as const,
              historyNumber: "915047900063",
              manufacturingDate: date,
              practicalExpiry: date.add({ months: 6 }),
            },
          })),
        observeOutputPhase: createPublicationObserver(context),
      })
      if (!result.ok || result.currentPath === null || result.workingPath === undefined)
        throw new Error(JSON.stringify(result))
      const settled = await createSettlement(context)({
        kind: "published",
        currentPath: result.currentPath,
      })
      if (!failCommit) {
        expect(settled).toMatchObject({ kind: "committed" })
        expect(ledger.getWorkspace(workspaceId)?.currentRoot).toBe(result.workingPath)
      }
      return { ...result, workingPath: result.workingPath, workspaceId, runId, settled }
    } finally {
      await overlay.cleanup()
    }
  }
  return {
    root,
    run,
    ledger: () => ledger,
    reopen: async () => {
      ledger.close()
      const reopened = await openProvenanceLedger({ databasePath })
      if (reopened.kind !== "ready") throw new Error(reopened.kind)
      ledger = reopened.ledger
    },
  }
}

test("A -> B -> A isolates physical output and ledger roots; restart and rollover preserve per-label state", async () => {
  const f = await fixture()
  const a = await f.run("A", ["a.lafx"])
  const b = await f.run("B", ["b.lafx"])
  expect(a.currentPath).not.toBe(b.currentPath)
  await f.reopen()
  const again = await f.run("A", ["b.lafx"])
  expect(again.readyFiles).toEqual(["a.lafx", "b.lafx"])
  const next = await f.run("A", ["a.lafx"], "2026-09-14")
  expect(next.readyFiles).toEqual(["a.lafx"])
  expect(await readFile(join(next.workingPath, "b.lafx"))).toEqual(
    await readFile(join(again.workingPath, "b.lafx")),
  )
  expect(
    f.ledger().getLatestPublishedHistory(a.workspaceId, labelKeyFor("b.lafx"))?.historyNumber,
  ).toBe("915047900063")
  const empty = await f.run("A", [], "2026-09-14", ["a.lafx", "b.lafx"])
  expect(empty.readyFiles).toEqual([])
  expect((await scanLabelFolder(empty.workingPath)).ok).toBe(true)
  expect(f.ledger().getWorkspace(b.workspaceId)?.currentRoot).toBe(b.workingPath)
}, 60_000)

test("ready manifest edits cannot turn unvalidated labels into successful printable files", async () => {
  const f = await fixture()
  const result = await f.run("A", ["a.lafx"])
  const manifestPath = `${result.workingPath}.json`
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
  await writeFile(manifestPath, JSON.stringify({ ...manifest, ready: [] }))
  expect(
    await resolveWorkspace(f.ledger(), {
      originalRoot: join(f.root, "A"),
      currentRoot: null,
      outputRoot: join(f.root, "output"),
      stagingParentPath: join(f.root, "staging"),
    }),
  ).toMatchObject({ ok: false, reason: "wrong_root" })
})

test("all excluded first enrollment commits no invented per-label knowledge", async () => {
  const f = await fixture()
  const empty = await f.run("A", [], "2026-09-13", ["a.lafx", "b.lafx"])
  expect(empty.readyFiles).toEqual([])
  expect(f.ledger().getLatestPublishedHistory(empty.workspaceId, labelKeyFor("a.lafx"))).toBeNull()
})

test("interrupted ledger commit recovers from its journal after reopen, retaining new bytes as evidence", async () => {
  const f = await fixture()
  const previous = await f.run("A", ["a.lafx"])
  const interrupted = await f.run("A", ["b.lafx"], "2026-09-13", [], true)
  expect(interrupted.settled).toEqual({ kind: "recovery_required", reason: "ledger_commit_failed" })
  expect(f.ledger().getWorkspace(previous.workspaceId)?.currentRoot).toBe(previous.workingPath)
  await f.reopen()
  expect(await recoverProvenanceDailyPublication(f.ledger(), interrupted.runId)).toEqual({
    kind: "rolled_back",
    evidencePath: interrupted.workingPath,
  })
  expect(f.ledger().getPublicationPhase(interrupted.runId)).toBe("rolled_back")
  const evidence = await scanLabelFolder(interrupted.workingPath)
  expect(evidence.ok).toBe(true)
  const rerun = await f.run("A", ["b.lafx"])
  expect(rerun.readyFiles).toEqual(["a.lafx", "b.lafx"])
}, 60_000)

test("approved template reset removes only changed labels from ready state and preserves compatible history", async () => {
  const f = await fixture()
  const before = await f.run("A", ["a.lafx", "b.lafx"])
  const revised = join(f.root, "revised")
  await cp(join(f.root, "A"), revised, { recursive: true })
  const changed = Buffer.concat([
    await readFile(join(revised, "b.lafx")),
    Buffer.from("new template"),
  ])
  await writeFile(join(revised, "b.lafx"), changed)
  const result = await migrateProvenanceWorkspace({
    ledger: f.ledger(),
    workspaceId: before.workspaceId,
    newOriginalRoot: revised,
    mode: "template_revision",
    approvedResetRelativePaths: ["b.lafx"],
    outputDirectory: join(f.root, "output"),
    archiveDirectory: join(f.root, "archives"),
  })
  expect(result).toMatchObject({
    kind: "migrated",
    preservedRelativePaths: ["a.lafx"],
    resetRelativePaths: ["b.lafx"],
  })
  if (result.kind !== "migrated") throw new Error(JSON.stringify(result))
  const manifest = await readDailyManifest(result.currentRoot)
  expect(manifest?.ready.map((item) => item.relativePath)).toEqual(["a.lafx"])
  expect(
    f.ledger().getLatestPublishedHistory(before.workspaceId, labelKeyFor("a.lafx"))?.historyNumber,
  ).toBe("915047900063")
  expect(f.ledger().getLatestPublishedHistory(before.workspaceId, labelKeyFor("b.lafx"))).toBeNull()
  expect(await readFile(join(result.currentRoot, "b.lafx"))).toEqual(changed)
  expect(await readFile(join(before.workingPath, "b.lafx"))).not.toEqual(changed)
}, 60_000)
