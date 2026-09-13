// @vitest-environment node
import { createHash } from "node:crypto"
import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, test } from "vitest"
import { makeEditableLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import { openProvenanceLedger } from "../electron/provenance-ledger.ts"
import {
  labelKeyFor,
  resolveRootIdentity,
  workspaceIdFor,
} from "../electron/provenance-validation-observations.ts"
import { resolveWorkspace } from "../electron/provenance-validation-workspace.ts"
import { migrateProvenanceWorkspace } from "../electron/provenance-workspace-migration.ts"

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "workspace-migration-"))
  const original = join(root, "original")
  await mkdir(original)
  const bytes = makeEditableLafxTestFixture()
  await writeFile(join(original, "a.lafx"), bytes)
  await writeFile(join(original, "stable.lafx"), bytes)
  const opened = await openProvenanceLedger({ databasePath: join(root, "ledger.sqlite") })
  if (opened.kind !== "ready") throw new Error(opened.kind)
  const ledger = opened.ledger
  cleanups.push(async () => {
    ledger.close()
    await rm(root, { recursive: true, force: true })
  })
  const canonical = await realpath(original)
  const id = workspaceIdFor(canonical)
  const identity = await resolveRootIdentity(original)
  ledger.createWorkspace({
    id,
    originalRoot: canonical,
    originalRootIdentity: identity,
    currentRoot: canonical,
    currentRootIdentity: identity,
    outputRoot: join(root, "output"),
    outputRootIdentity: null,
  })
  ledger.beginRun({ id: "enroll", workspaceId: id, parentRunId: null })
  const observed = {
    labelKey: labelKeyFor("a.lafx"),
    relativePath: "a.lafx",
    byteLength: bytes.length,
    contentSha256: createHash("sha256").update(bytes).digest("hex"),
    historyNumber: "951089200145",
    productMappingKey: "product",
    structuralFingerprint: "structure",
  }
  ledger.recordObservations(
    "enroll",
    ["a.lafx", "stable.lafx"].flatMap((relativePath) => [
      { ...observed, relativePath, labelKey: labelKeyFor(relativePath), role: "original" },
      { ...observed, relativePath, labelKey: labelKeyFor(relativePath), role: "field_current" },
    ]),
  )
  ledger.commitRun("enroll")
  const migrate = (
    newOriginalRoot: string,
    mode: "relocation" | "template_revision",
    approvedResetRelativePaths: readonly string[] = [],
  ) =>
    migrateProvenanceWorkspace({
      ledger,
      workspaceId: id,
      newOriginalRoot,
      mode,
      approvedResetRelativePaths,
      outputDirectory: join(root, "output"),
      archiveDirectory: join(root, "archive"),
    })
  return { root, original, id, ledger, migrate, bytes }
}

test("verified relocation retains workspace ID and per-label history without weakening root checks", async () => {
  const f = await fixture()
  const moved = join(f.root, "moved")
  await rename(f.original, moved)
  expect(
    await resolveWorkspace(f.ledger, {
      originalRoot: moved,
      currentRoot: null,
      outputRoot: join(f.root, "output"),
      stagingParentPath: f.root,
      workspaceId: f.id,
    }),
  ).toMatchObject({ ok: false })
  const result = await f.migrate(moved, "relocation")
  expect(result).toMatchObject({ kind: "migrated", workspaceId: f.id })
  expect(f.ledger.getLatestPublishedHistory(f.id, labelKeyFor("a.lafx"))?.historyNumber).toBe(
    "951089200145",
  )
  const resolved = await resolveWorkspace(f.ledger, {
    originalRoot: moved,
    currentRoot: null,
    outputRoot: join(f.root, "output"),
    stagingParentPath: f.root,
  })
  expect(resolved).toMatchObject({ ok: true, value: { workspaceId: f.id } })
})

test("template revision adds labels while preserving compatible fields; incompatible bytes do not rebind", async () => {
  const f = await fixture()
  const revised = join(f.root, "revision")
  await cp(f.original, revised, { recursive: true })
  await writeFile(join(revised, "b.lafx"), makeEditableLafxTestFixture())
  const revisedResult = await f.migrate(revised, "template_revision")
  expect(revisedResult).toMatchObject({ kind: "migrated" })
  const workspace = f.ledger.getWorkspace(f.id)
  if (workspace === null) throw new Error("Workspace disappeared")
  expect(await readFile(join(workspace.currentRoot, "a.lafx"))).toEqual(f.bytes)
  expect(f.ledger.getLatestPublishedHistory(f.id, labelKeyFor("a.lafx"))?.historyNumber).toBe(
    "951089200145",
  )
  expect(f.ledger.getLatestPublishedHistory(f.id, labelKeyFor("b.lafx"))).toBeNull()
  const bad = join(f.root, "bad")
  await cp(revised, bad, { recursive: true })
  await writeFile(join(bad, "a.lafx"), Buffer.concat([f.bytes, Buffer.from("tampering")]))
  expect(await f.migrate(bad, "template_revision")).toMatchObject({
    kind: "blocked",
    reason: "incompatible_labels",
    relativePaths: ["a.lafx"],
  })
  expect(f.ledger.getWorkspace(f.id)).toEqual(workspace)
  const approved = await f.migrate(bad, "template_revision", ["a.lafx"])
  expect(approved).toMatchObject({ kind: "migrated", resetRelativePaths: ["a.lafx"] })
  expect(f.ledger.getLatestPublishedHistory(f.id, labelKeyFor("a.lafx"))).toBeNull()
  expect(f.ledger.getLatestPublishedHistory(f.id, labelKeyFor("stable.lafx"))?.historyNumber).toBe(
    "951089200145",
  )
  expect(
    f.ledger.getRunObservations("enroll").filter((item) => item.labelKey === labelKeyFor("a.lafx")),
  ).toHaveLength(2)
})
