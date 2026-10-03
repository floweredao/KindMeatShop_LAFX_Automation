// @vitest-environment node

import { randomUUID } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { expect, test } from "vitest"
import { scanLabelFolder } from "../../../src/label-inventory.ts"
import { locateLafxEditableFields } from "../../../src/lafx-editable-fields.ts"
import {
  makeEditableLafxTestFixture,
  makeEditableLafxWithExpiryFixture,
} from "../../../tests/lafx-test-fixture.ts"
import type { DesktopValidationRequest, DesktopValidationResult } from "../electron/contracts.ts"
import { listManagedBackups, restoreManagedBackup } from "../electron/managed-label-backups.ts"
import { openManagedLabelStore } from "../electron/managed-label-store.ts"
import {
  listTemplateCandidates,
  registerTemplateLabels,
  undoTemplateRegistration,
} from "../electron/managed-label-templates.ts"
import { structuralFingerprintOf } from "../electron/provenance-validation-observations.ts"
import { runDesktopValidation } from "../electron/validation-adapter.ts"
import {
  allPaths,
  domesticHistory,
  domesticPath,
  selectionFixture,
} from "./provenance-selection-support.ts"

type Fixture = Awaited<ReturnType<typeof selectionFixture>>

const addedPath = "소고기/한우안심500g.lafx"
const redesigned = makeEditableLafxTestFixture(domesticHistory, "소비기한:제조일로부터 7개월")

function bulk(fixture: Fixture, paths: readonly string[]): DesktopValidationRequest {
  return {
    mode: "bulk",
    listedLabelFolder: fixture.fixture.labelFolder,
    listedLabelPaths: paths,
    excludedLabelPaths: [],
  }
}

const managed = (fixture: Fixture) => ({
  dataRoot: join(fixture.fixture.root, "managed"),
  appStatePath: join(fixture.fixture.root, "app-state.json"),
})

async function managedRun(
  fixture: Fixture,
  request: DesktopValidationRequest,
  day: string,
): Promise<Extract<DesktopValidationResult, { readonly kind: "completed" }>> {
  const result = await runDesktopValidation(fixture.settings, request, {
    historyGateway: fixture.gateway,
    manufacturingDate: Temporal.PlainDate.from(day),
    sessionId: randomUUID(),
    provenance: {
      currentRoot: null,
      ledger: fixture.ledger(),
      stagingParentPath: fixture.input().stagingParentPath,
    },
    managed: managed(fixture),
  })
  if (result.kind !== "completed") throw new Error(JSON.stringify(result))
  return result
}

const store = (fixture: Fixture) =>
  openManagedLabelStore({
    ...managed(fixture),
    activeRoot: fixture.settings.labelFolder,
    ledger: fixture.ledger(),
  })

const label = (fixture: Fixture, relativePath: string) =>
  join(fixture.fixture.labelFolder, relativePath)

async function enrolled(domestic?: Buffer): Promise<Fixture> {
  const fixture = await selectionFixture()
  fixture.allowImport()
  if (domestic !== undefined) await writeFile(label(fixture, domesticPath), domestic)
  await managedRun(fixture, bulk(fixture, allPaths), "2026-09-01")
  return fixture
}

async function templateHashes(root: string) {
  const scan = await scanLabelFolder(root)
  if (!scan.ok) throw new Error(scan.error.kind)
  return scan.labels.map((item) => [item.relativePath, item.sha256])
}

test("a label added after registration is patched once staff registers it", async () => {
  // Given
  const fixture = await enrolled()
  await writeFile(label(fixture, addedPath), makeEditableLafxTestFixture(domesticHistory))
  try {
    const opened = await store(fixture)
    const previousTemplate = opened.templateRoot
    const before = await templateHashes(previousTemplate)
    const candidates = await listTemplateCandidates(opened)
    expect(candidates).toEqual([
      { kind: "new", relativePath: addedPath, sha256: expect.any(String) },
    ])
    // When
    await registerTemplateLabels(opened, candidates)
    const result = await managedRun(fixture, bulk(fixture, [...allPaths, addedPath]), "2026-09-02")
    // Then
    expect(result.modifiedFiles).toContain(addedPath)
    expect(result.failedFiles).toEqual([])
    expect(await templateHashes(previousTemplate)).toEqual(before)
    expect((await store(fixture)).templateRoot).not.toBe(previousTemplate)
  } finally {
    await fixture.cleanup()
  }
})

test("a redesigned label keeps its history and is patched once registered", async () => {
  // Given
  const fixture = await enrolled()
  await writeFile(label(fixture, domesticPath), redesigned)
  const adoptedBefore = fixture.knowledge(domesticPath).adoption
  try {
    const opened = await store(fixture)
    const candidates = await listTemplateCandidates(opened)
    expect(candidates.map(({ kind, relativePath }) => ({ kind, relativePath }))).toEqual([
      { kind: "changed", relativePath: domesticPath },
    ])
    // When
    await registerTemplateLabels(opened, candidates)
    const result = await managedRun(fixture, bulk(fixture, allPaths), "2026-09-02")
    // Then
    expect(result.modifiedFiles).toContain(domesticPath)
    expect(result.failedFiles).toEqual([])
    const adopted = fixture.knowledge(domesticPath).adoption
    expect(adopted?.adoptedHistoryNumber).toBe(adoptedBefore?.adoptedHistoryNumber)
    expect(adopted?.structuralFingerprint).toBe(structuralFingerprintOf(redesigned))
    const patched = await readFile(label(fixture, domesticPath))
    expect(patched.includes(Buffer.from("제조일로부터 7개월", "utf16le"))).toBe(true)
  } finally {
    await fixture.cleanup()
  }
})

test("undoing the latest registration returns to the previous template", async () => {
  // Given
  const fixture = await enrolled()
  await writeFile(label(fixture, domesticPath), redesigned)
  try {
    const opened = await store(fixture)
    const previousTemplate = opened.templateRoot
    await registerTemplateLabels(opened, await listTemplateCandidates(opened))
    // When
    const undone = await undoTemplateRegistration(await store(fixture))
    const result = await managedRun(fixture, bulk(fixture, allPaths), "2026-09-02")
    // Then
    expect(undone).toEqual([domesticPath])
    expect((await store(fixture)).templateRoot).toBe(previousTemplate)
    expect(result.failedFiles).toContainEqual(
      expect.objectContaining({ relativePath: domesticPath, reason: "label_content_changed" }),
    )
    expect(await readFile(label(fixture, domesticPath))).toEqual(redesigned)
  } finally {
    await fixture.cleanup()
  }
})

test("restoring an older backup keeps the registered template as the anchor", async () => {
  // Given: the redesigned label was registered and patched, then staff restores the old design.
  const fixture = await enrolled()
  await writeFile(label(fixture, domesticPath), redesigned)
  try {
    const opened = await store(fixture)
    await registerTemplateLabels(opened, await listTemplateCandidates(opened))
    await managedRun(fixture, bulk(fixture, allPaths), "2026-09-02")
    const listing = await listManagedBackups(await store(fixture))
    if (listing.kind !== "ready") throw new Error(listing.kind)
    const oldest = [...listing.backups].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
    if (oldest === undefined) throw new Error("No backup")
    const restored = await restoreManagedBackup(await store(fixture), {
      backupId: oldest.backupId,
      expectedAuthorityRevision: listing.authorityRevision,
      scope: { kind: "label", relativePath: domesticPath },
    })
    expect(restored.kind).toBe("restored")
    // When
    const result = await managedRun(fixture, bulk(fixture, allPaths), "2026-09-03")
    // Then
    expect(result.failedFiles).toContainEqual(
      expect.objectContaining({ relativePath: domesticPath, reason: "label_content_changed" }),
    )
  } finally {
    await fixture.cleanup()
  }
})

test("a label keeps the period end its registered template prints", async () => {
  // Given: the template counts 7 days from the day after packaging; staff typed a +6 date.
  const fixture = await enrolled(
    makeEditableLafxWithExpiryFixture("2026.01.14", "소비기한:제조일로부터 7일", domesticHistory),
  )
  await writeFile(
    label(fixture, domesticPath),
    makeEditableLafxWithExpiryFixture("2026.01.13", "소비기한:제조일로부터 7일", domesticHistory),
  )
  try {
    // When
    const result = await managedRun(fixture, bulk(fixture, allPaths), "2026-09-02")
    // Then
    const fields = locateLafxEditableFields(await readFile(label(fixture, domesticPath)))
    expect(fields?.practicalExpiry.content.value).toBe("2026.09.09")
    expect(result.historySources).toContainEqual(
      expect.objectContaining({
        relativePath: domesticPath,
        expiryRule: { note: "template_rule_over_label", periodEnd: "same_day" },
      }),
    )
  } finally {
    await fixture.cleanup()
  }
})
