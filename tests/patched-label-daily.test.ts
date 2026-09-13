import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { scanLabelFolder } from "../src/label-inventory.ts"
import { workspacePublicationPaths } from "../src/patched-label-daily.ts"
import { writePatchedLabelDirectory } from "../src/patched-label-output.ts"
import { makeEditableLafxTestFixture } from "./lafx-test-fixture.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "daily-labels-"))
  roots.push(root)
  const source = join(root, "source")
  await mkdir(source)
  for (const name of ["a.lafx", "b.lafx"])
    await writeFile(join(source, name), makeEditableLafxTestFixture())
  let currentRoot: string | null = null
  let sequence = 0
  const run = async (
    paths: string[],
    options: {
      day?: string
      excluded?: string[]
      fail?: boolean
      workspaceId?: string
      observe?: (event: { phase: string }) => Promise<void>
    } = {},
  ) => {
    const scanned = await scanLabelFolder(currentRoot ?? source)
    if (!scanned.ok) throw new Error("scan")
    const day = Temporal.PlainDate.from(options.day ?? "2026-09-13")
    const result = await writePatchedLabelDirectory({
      sourceRootPath: currentRoot ?? source,
      labels: scanned.labels,
      outputDirectory: join(root, "output"),
      archiveDirectory: join(root, "archives"),
      sessionId: `run-${++sequence}`,
      outputDate: day,
      outputKind: sequence % 2 ? "individual" : "bulk",
      publication: {
        workspaceId: options.workspaceId ?? "a".repeat(32),
        currentRoot,
        excludedRelativePaths: options.excluded ?? [],
      },
      patches: scanned.labels
        .filter((label) => paths.includes(label.relativePath))
        .map((label) => ({
          label,
          values: {
            kind: "history_and_dates" as const,
            historyNumber: options.fail ? "" : "915047900063",
            manufacturingDate: day,
            practicalExpiry: day.add({ months: 6 }),
          },
        })),
      ...(options.observe === undefined ? {} : { observeOutputPhase: options.observe }),
    })
    if (result.ok && result.workingPath !== undefined) currentRoot = result.workingPath
    return result
  }
  return {
    root,
    source,
    run,
    current: () => {
      if (currentRoot === null) throw new Error("No working state")
      return currentRoot
    },
  }
}
async function names(path: string | null) {
  if (path === null) return []
  const scan = await scanLabelFolder(path)
  if (!scan.ok) {
    if (scan.error.kind === "no_label_files") return []
    throw new Error(JSON.stringify(scan))
  }
  return scan.labels.map((x) => x.relativePath)
}

test("bulk and individual accumulate and repeated A preserves B; rollover preserves working bytes", async () => {
  const f = await fixture()
  const original = await readFile(join(f.source, "a.lafx"))
  const a = await f.run(["a.lafx"])
  expect(a.ok).toBe(true)
  if (!a.ok) return
  expect(await names(a.currentPath)).toEqual(["a.lafx"])
  const b = await f.run(["b.lafx"])
  expect(b.ok).toBe(true)
  if (!b.ok) return
  expect(await names(b.currentPath)).toEqual(["a.lafx", "b.lafx"])
  const bBytes = await readFile(join(f.current(), "b.lafx"))
  const again = await f.run(["a.lafx"])
  expect(again.ok).toBe(true)
  if (!again.ok) return
  expect(await names(again.currentPath)).toEqual(["a.lafx", "b.lafx"])
  const next = await f.run(["a.lafx"], { day: "2026-09-14" })
  expect(next.ok).toBe(true)
  if (!next.ok) return
  expect(await names(next.currentPath)).toEqual(["a.lafx"])
  expect(await readFile(join(f.current(), "b.lafx"))).toEqual(bBytes)
  expect(await readFile(join(f.source, "a.lafx"))).toEqual(original)
  expect(next.archivedCount).toBe(1)
})

test("failed and excluded ready files are invalidated even with no new successes, without losing working state", async () => {
  const f = await fixture()
  const first = await f.run(["a.lafx", "b.lafx"])
  expect(first.ok).toBe(true)
  const aBytes = await readFile(join(f.current(), "a.lafx"))
  const failed = await f.run(["a.lafx"], { fail: true })
  expect(failed.ok).toBe(true)
  if (!failed.ok) return
  expect(await names(failed.currentPath)).toEqual(["b.lafx"])
  expect(await readFile(join(f.current(), "a.lafx"))).toEqual(aBytes)
  const empty = await f.run([], { excluded: ["a.lafx", "b.lafx"] })
  expect(empty.ok).toBe(true)
  if (!empty.ok) return
  expect(await names(empty.currentPath)).toEqual([])
  expect(await names(f.current())).toEqual(["a.lafx", "b.lafx"])
})

test("workspace paths are physically isolated under shared chosen bases", () => {
  const a = workspacePublicationPaths({
    workspaceId: "a".repeat(32),
    outputDirectory: "/output",
    archiveDirectory: "/archives",
  })
  const b = workspacePublicationPaths({
    workspaceId: "b".repeat(32),
    outputDirectory: "/output",
    archiveDirectory: "/archives",
  })
  expect(a.outputDirectory).not.toBe(b.outputDirectory)
  expect(a.archiveDirectory).not.toBe(b.archiveDirectory)
  expect(a.outputDirectory).toBe(`/output/workspace-${"a".repeat(32)}`)
})

test("journal rejection rolls back ready output and keeps last working generation", async () => {
  const f = await fixture()
  const first = await f.run(["a.lafx"])
  expect(first.ok).toBe(true)
  if (!first.ok) return
  const prior = f.current()
  const failed = await f.run(["b.lafx"], {
    observe: async (event) => {
      if (event.phase === "published") throw new Error("interruption")
    },
  })
  expect(failed.ok).toBe(false)
  expect(await names(first.currentPath)).toEqual(["a.lafx"])
  expect(f.current()).toBe(prior)
  const recovered = await f.run(["b.lafx"])
  expect(recovered.ok).toBe(true)
  if (!recovered.ok) return
  expect(await names(recovered.currentPath)).toEqual(["a.lafx", "b.lafx"])
})
