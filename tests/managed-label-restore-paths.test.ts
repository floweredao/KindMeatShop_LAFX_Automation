import { expect, test } from "bun:test"
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { scanLabelFolder } from "../src/label-inventory.ts"
import {
  prepareManagedLabelPublication,
  recoverManagedLabelPublication,
} from "../src/managed-label-publication.ts"
import { makeLafxTestFixture } from "./lafx-test-fixture.ts"

async function restoreFixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "managed-restore-parent-")))
  const activeRoot = join(root, "active")
  const operationDirectory = join(root, "operations")
  await mkdir(activeRoot)
  await mkdir(operationDirectory)
  const bytes = Buffer.from(makeLafxTestFixture("restore"))
  await writeFile(join(activeRoot, "neighbor.lafx"), bytes)
  const scan = await scanLabelFolder(activeRoot)
  if (!scan.ok) throw new Error(scan.error.kind)
  return {
    root,
    bytes,
    input: {
      activeRoot,
      operationDirectory,
      operationId: "restore-parent",
      expectedLabels: scan.labels,
      replacements: [],
      restoreAdditions: [{ relativePath: "missing/nested/restored.lafx", bytes }],
    },
  }
}

test("restores nested missing parents without rewriting the neighbor", async () => {
  // Given
  const f = await restoreFixture()
  try {
    const prepared = await prepareManagedLabelPublication(f.input)
    if (!prepared.ok) throw new Error(prepared.error.reason)
    // When
    expect(await prepared.value.apply()).toEqual({ ok: true, value: undefined })
    expect(await prepared.value.markCommitted()).toEqual({ ok: true, value: undefined })
    // Then
    expect(await readFile(join(f.input.activeRoot, "missing/nested/restored.lafx"))).toEqual(
      f.bytes,
    )
    expect(await readFile(join(f.input.activeRoot, "neighbor.lafx"))).toEqual(f.bytes)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test("pending recovery resolves interruption after parent creation before the file write", async () => {
  // Given
  const f = await restoreFixture()
  try {
    const prepared = await prepareManagedLabelPublication({
      ...f.input,
      beforeStep: ({ step }) => {
        if (step === "stage-replacement") throw new Error("interrupted after directory creation")
      },
    })
    if (!prepared.ok) throw new Error(prepared.error.reason)
    expect((await prepared.value.apply()).ok).toBe(false)
    // When: a fresh handle reconstructs recovery exclusively from durable evidence.
    const recovered = await recoverManagedLabelPublication({
      activeRoot: f.input.activeRoot,
      operationDirectory: f.input.operationDirectory,
      receipt: prepared.value.receipt,
      decision: "pending",
    })
    // Then
    expect(recovered).toEqual({ ok: true, value: undefined })
    await expect(
      readFile(join(f.input.activeRoot, "missing/nested/restored.lafx")),
    ).rejects.toMatchObject({ code: "ENOENT" })
    expect(await readFile(join(f.input.activeRoot, "neighbor.lafx"))).toEqual(f.bytes)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test.each(["file", "symlink"] as const)(
  "rejects a conflicting restore parent %s before creating an operation",
  async (kind) => {
    // Given
    const f = await restoreFixture()
    try {
      if (kind === "file") await writeFile(join(f.input.activeRoot, "missing"), "keep")
      else await symlink(f.input.operationDirectory, join(f.input.activeRoot, "missing"), "dir")
      // When
      const result = await prepareManagedLabelPublication(f.input)
      // Then
      expect(result.ok).toBe(false)
      expect(await readdir(f.input.operationDirectory)).toEqual([])
      expect(await readFile(join(f.input.activeRoot, "neighbor.lafx"))).toEqual(f.bytes)
    } finally {
      await rm(f.root, { recursive: true, force: true })
    }
  },
)

test("rejects excessive restored nesting before creating directories", async () => {
  // Given
  const f = await restoreFixture()
  try {
    // When
    const result = await prepareManagedLabelPublication({
      ...f.input,
      restoreAdditions: [{ relativePath: `${"nested/".repeat(33)}restored.lafx`, bytes: f.bytes }],
    })
    // Then
    expect(result.ok).toBe(false)
    expect(await readdir(f.input.activeRoot)).toEqual(["neighbor.lafx"])
    expect(await readdir(f.input.operationDirectory)).toEqual([])
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test("rejects projected restore entry overflow before creating directories", async () => {
  // Given
  const f = await restoreFixture()
  try {
    for (let index = 0; index < 1023; index++)
      await writeFile(join(f.input.activeRoot, `note-${index}.txt`), "")
    // When
    const result = await prepareManagedLabelPublication(f.input)
    // Then
    expect(result.ok).toBe(false)
    expect(await readdir(f.input.operationDirectory)).toEqual([])
    expect(await readdir(f.input.activeRoot)).toHaveLength(1024)
  } finally {
    await rm(f.root, { recursive: true, force: true })
  }
})
