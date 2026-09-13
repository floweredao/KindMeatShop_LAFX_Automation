import { expect, test } from "bun:test"
import assert from "node:assert/strict"
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { scanLabelFolder } from "../src/label-inventory.ts"
import { locateLafxHistoryNumber } from "../src/lafx-editable-fields.ts"
import { writePatchedLabelDirectory } from "../src/patched-label-output.ts"
import { readPrintedDuration } from "../src/printed-duration.ts"
import { readFileSha256 } from "../src/source-integrity.ts"

// Real sources are copied before every write; matching/provider policy is independently tested.
test("real Austrian and Hanwoo copies accumulate across A -> B -> A, rollover and exclusion without changing original96", async () => {
  const sourceRoot = resolve("sources/이력번호(라벨지)")
  const before = await scanLabelFolder(sourceRoot)
  assert(before.ok)
  const workbook = resolve("sources/이력번호 관리대장.xlsx")
  const workbookHash = await readFileSha256(workbook)
  const selected = before.labels.filter(
    (label) =>
      label.relativePath.normalize("NFC").includes("오스트리아") ||
      label.relativePath.normalize("NFC").includes("한우사태 400g"),
  )
  expect(selected).toHaveLength(2)
  const root = await mkdtemp(join(tmpdir(), "real-daily-labels-"))
  try {
    for (const workspace of ["A", "B"])
      for (const label of selected) {
        const destination = join(root, workspace, ...label.relativePath.split("/"))
        await mkdir(dirname(destination), { recursive: true })
        await copyFile(label.absolutePath, destination)
      }
    const current = new Map<string, string>()
    let sequence = 0
    const run = async (
      workspace: string,
      indices: number[],
      day = "2026-09-13",
      excluded: string[] = [],
    ) => {
      const source = current.get(workspace) ?? join(root, workspace)
      const scan = await scanLabelFolder(source)
      assert(scan.ok)
      const date = Temporal.PlainDate.from(day)
      const paths = new Set(indices.map((index) => selected[index]?.relativePath))
      const patches = []
      for (const label of scan.labels.filter((item) => paths.has(item.relativePath))) {
        const bytes = await readFile(label.absolutePath)
        const duration = readPrintedDuration(bytes)
        assert(duration.ok)
        const history = locateLafxHistoryNumber(bytes)
        assert(history !== null)
        patches.push({
          label,
          values: {
            kind: "history_and_dates" as const,
            historyNumber: String(history),
            manufacturingDate: date,
            practicalExpiry:
              duration.duration.unit === "days"
                ? date.add({ days: duration.duration.value - 1 })
                : date.add({ months: duration.duration.value }),
          },
        })
      }
      const output = await writePatchedLabelDirectory({
        labels: scan.labels,
        patches,
        sourceRootPath: source,
        sessionId: `real-${++sequence}`,
        outputDate: date,
        outputDirectory: join(root, "output"),
        archiveDirectory: join(root, "archives"),
        publication: {
          workspaceId: (workspace === "A" ? "a" : "b").repeat(32),
          currentRoot: current.get(workspace) ?? null,
          excludedRelativePaths: excluded,
        },
      })
      assert(output.ok, JSON.stringify(output))
      assert(output.workingPath !== undefined)
      current.set(workspace, output.workingPath)
      return output
    }
    const a = await run("A", [0])
    expect(a.readyFiles).toHaveLength(1)
    const b = await run("B", [1])
    expect(b.currentPath).not.toBe(a.currentPath)
    const again = await run("A", [1])
    expect(again.readyFiles).toHaveLength(2)
    const repeated = await run("A", [0])
    expect(repeated.readyFiles).toHaveLength(2)
    const next = await run("A", [0], "2026-09-14")
    expect(next.readyFiles).toEqual(selected.slice(0, 1).map((label) => label.relativePath))
    const empty = await run(
      "A",
      [],
      "2026-09-14",
      selected.map((label) => label.relativePath),
    )
    expect(empty.readyFiles).toEqual([])
    assert(empty.workingPath !== undefined)
    const working = await scanLabelFolder(empty.workingPath)
    assert(working.ok)
    expect(working.labels).toHaveLength(2)
    const after = await scanLabelFolder(sourceRoot)
    assert(after.ok)
    expect(after.labels.map((label) => [label.relativePath, label.sha256])).toEqual(
      before.labels.map((label) => [label.relativePath, label.sha256]),
    )
    expect(await readFileSha256(workbook)).toBe(workbookHash)
    expect(after.labels.length + 1).toBe(96)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
