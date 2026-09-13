import { randomUUID } from "node:crypto"
import { mkdir, open, rename } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { scanLabelFolder } from "../../../src/label-inventory.ts"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import { readDailyManifest, workspacePublicationPaths } from "../../../src/patched-label-daily.ts"
import { writePatchedLabelDirectory } from "../../../src/patched-label-output.ts"
import { preparedDirectoryMatches } from "../../../src/patched-label-output-verification.ts"
import { canonicalizePotentialPath, pathsOverlap } from "../../../src/patched-label-path-safety.ts"
import { readImmutableLabels } from "../../../src/patched-label-unchanged.ts"
import { labelInventoriesMatch, verifySourceSnapshot } from "../../../src/source-integrity.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import type { LedgerObservationInput } from "./provenance-ledger-contracts.ts"
import { labelKeyFor, structuralFingerprintOf } from "./provenance-validation-observations.ts"
import {
  overlayRoot,
  resolveProvenanceRootIdentity as resolveRootIdentity,
} from "./provenance-validation-workspace.ts"

export type WorkspaceMigrationResult =
  | {
      readonly kind: "migrated"
      readonly workspaceId: string
      readonly currentRoot: string
      readonly preservedRelativePaths: readonly string[]
      readonly resetRelativePaths: readonly string[]
    }
  | {
      readonly kind: "blocked"
      readonly reason:
        | "unknown_workspace"
        | "unverified_baseline"
        | "wrong_root"
        | "incompatible_labels"
        | "source_changed"
      readonly relativePaths?: readonly string[]
    }
  | { readonly kind: "recovery_required"; readonly evidencePath: string }

/**
 * Explicit enrollment revision, never a root-check bypass. Relocation requires
 * exact recorded membership/hashes. Compatible template revisions may add new
 * labels but may not silently reuse a changed/deleted label's identity/history.
 * Incompatible paths require explicit reset approval. Their old observations,
 * bytes and adoption records remain; reset epochs prevent accidental rebinding.
 */
export async function migrateProvenanceWorkspace(input: {
  readonly ledger: ProvenanceLedger
  readonly workspaceId: string
  readonly newOriginalRoot: string
  readonly mode: "relocation" | "template_revision"
  readonly outputDirectory: string
  readonly archiveDirectory?: string
  readonly approvedResetRelativePaths?: readonly string[]
}): Promise<WorkspaceMigrationResult> {
  const { ledger, workspaceId } = input
  const stored = ledger.getWorkspace(workspaceId)
  if (stored === null) return { kind: "blocked", reason: "unknown_workspace" }
  const baseline = ledger.getActiveBaseline(workspaceId)
  if (baseline === null) return { kind: "blocked", reason: "unverified_baseline" }
  const next = await overlayRoot(input.newOriginalRoot)
  if (next === null) return { kind: "blocked", reason: "wrong_root" }
  const owner = ledger.getWorkspaceForOriginalRoot(next.rootPath)
  if (owner !== null && owner.id !== workspaceId) return { kind: "blocked", reason: "wrong_root" }
  const scanned = await scanLabelFolder(next.rootPath)
  if (!scanned.ok) return { kind: "blocked", reason: "source_changed" }
  const priorOriginals = new Map(
    baseline.observations
      .filter((item) => item.role === "original")
      .map((item) => [item.relativePath, item]),
  )
  const nextByPath = new Map(scanned.labels.map((label) => [label.relativePath, label]))
  const incompatible = new Set<string>()
  for (const [path, prior] of priorOriginals)
    if (nextByPath.get(path)?.sha256 !== prior.contentSha256) incompatible.add(path)
  if (input.mode === "relocation")
    for (const path of nextByPath.keys()) if (!priorOriginals.has(path)) incompatible.add(path)
  const approved = new Set(input.approvedResetRelativePaths ?? [])
  if (
    incompatible.size > 0 &&
    (input.mode === "relocation" ||
      approved.size !== incompatible.size ||
      [...incompatible].some((path) => !approved.has(path)))
  )
    return {
      kind: "blocked",
      reason: "incompatible_labels",
      relativePaths: [...incompatible].sort(),
    }
  const current =
    stored.currentRoot === stored.originalRoot ? null : await overlayRoot(stored.currentRoot)
  if (
    stored.currentRoot !== stored.originalRoot &&
    (current === null || current.rootIdentity !== stored.currentRootIdentity)
  )
    return { kind: "blocked", reason: "wrong_root" }
  const paths = workspacePublicationPaths(input)
  const outputRoot = await canonicalizePotentialPath(paths.outputDirectory)
  if (pathsOverlap(next.rootPath, outputRoot)) return { kind: "blocked", reason: "wrong_root" }
  const runId = `migration-${randomUUID()}`
  const generation = join(outputRoot, ".migrations", runId)
  const temporary = `${generation}.tmp`
  let begun = false
  try {
    const originals = await readImmutableLabels(next.rootPath, scanned.labels)
    const originalFingerprints = new Map(
      originals.map((label) => [label.relativePath, structuralFingerprintOf(label.bytes)]),
    )
    const originalHistories = new Map(
      originals.map((label) => [
        label.relativePath,
        locateLafxHistoryNumber(label.bytes)?.toString() ?? null,
      ]),
    )
    const currentScan = current === null ? null : await scanLabelFolder(current.rootPath)
    if (currentScan !== null && !currentScan.ok)
      return { kind: "blocked", reason: "source_changed" }
    const retained =
      current === null || currentScan === null || !currentScan.ok
        ? []
        : await readImmutableLabels(current.rootPath, currentScan.labels)
    const fields = new Map(
      baseline.observations
        .filter((item) => item.role === "field_current")
        .map((item) => [item.relativePath, item]),
    )
    const retainedByPath = new Map(retained.map((label) => [label.relativePath, label]))
    // Only previously verified fields may override newly enrolled original bytes.
    for (const label of currentScan?.ok ? currentScan.labels : []) {
      const expected = fields.get(label.relativePath) ?? priorOriginals.get(label.relativePath)
      if (expected?.contentSha256 !== label.sha256)
        return { kind: "blocked", reason: "source_changed" }
    }
    const compatibleFields = new Map([...fields].filter(([path]) => !incompatible.has(path)))
    const working = originals.map((label) =>
      compatibleFields.has(label.relativePath)
        ? (retainedByPath.get(label.relativePath) ?? label)
        : label,
    )
    const manifest = await readDailyManifest(current?.rootPath ?? null)
    ledger.beginRun({ id: runId, workspaceId, parentRunId: baseline.run.id })
    begun = true
    const observations: LedgerObservationInput[] = scanned.labels.map((label) => ({
      labelKey: labelKeyFor(label.relativePath),
      relativePath: label.relativePath,
      role: "original",
      byteLength: label.size,
      contentSha256: label.sha256,
      historyNumber: originalHistories.get(label.relativePath) ?? null,
      productMappingKey: incompatible.has(label.relativePath)
        ? null
        : (priorOriginals.get(label.relativePath)?.productMappingKey ?? null),
      structuralFingerprint: incompatible.has(label.relativePath)
        ? (originalFingerprints.get(label.relativePath) ?? null)
        : (priorOriginals.get(label.relativePath)?.structuralFingerprint ??
          originalFingerprints.get(label.relativePath) ??
          null),
    }))
    observations.push(...compatibleFields.values())
    ledger.recordObservations(
      runId,
      observations.map(
        ({
          labelKey,
          relativePath,
          role,
          byteLength,
          contentSha256,
          historyNumber,
          productMappingKey,
          structuralFingerprint,
        }) => ({
          labelKey,
          relativePath,
          role,
          byteLength,
          contentSha256,
          historyNumber,
          productMappingKey,
          structuralFingerprint,
        }),
      ),
    )
    await mkdir(temporary, { recursive: true })
    if ((await canonicalizePotentialPath(temporary)) !== temporary)
      throw new Error("Migration path changed")
    for (const label of working) {
      const path = join(temporary, ...label.relativePath.split("/"))
      await mkdir(dirname(path), { recursive: true })
      const file = await open(path, "wx", 0o600)
      try {
        await file.writeFile(label.bytes)
        await file.sync()
      } finally {
        await file.close()
      }
    }
    if (!(await preparedDirectoryMatches(temporary, working)))
      throw new Error("Migration copy differs")
    const verified = await scanLabelFolder(next.rootPath)
    if (
      !verified.ok ||
      !labelInventoriesMatch(scanned.labels, verified.labels) ||
      (await resolveRootIdentity(next.rootPath)) !== next.rootIdentity
    )
      throw new Error("Migration source changed")
    if (current !== null && currentScan?.ok) {
      if (
        (await resolveRootIdentity(current.rootPath)) !== current.rootIdentity ||
        !(await verifySourceSnapshot(current.rootPath, { labels: currentScan.labels })).ok
      )
        throw new Error("Migration current changed")
    }
    const reconcileReady = incompatible.size > 0 && manifest !== null
    if (!reconcileReady)
      ledger.recordPublicationPhase({
        runId,
        phase: "prepared",
        detail: JSON.stringify({
          mode: input.mode,
          originalRoot: next.rootPath,
          workingPath: generation,
        }),
      })
    await rename(temporary, generation)
    let publishedRoot = generation
    if (reconcileReady) {
      const staged = await scanLabelFolder(generation)
      if (!staged.ok) throw new Error("Migration staging is unreadable")
      const published = await writePatchedLabelDirectory({
        labels: staged.labels,
        patches: [],
        sourceRootPath: generation,
        outputDirectory: input.outputDirectory,
        ...(input.archiveDirectory === undefined
          ? {}
          : { archiveDirectory: input.archiveDirectory }),
        outputDate: Temporal.PlainDate.from(manifest.day),
        sessionId: runId,
        publication: {
          workspaceId,
          currentRoot: current?.rootPath ?? null,
          excludedRelativePaths: [...incompatible],
        },
        verifyExternalSources: async () => {
          const original = await verifySourceSnapshot(next.rootPath, { labels: scanned.labels })
          if (!original.ok) return original
          return current !== null && currentScan?.ok
            ? await verifySourceSnapshot(current.rootPath, { labels: currentScan.labels })
            : { ok: true }
        },
        observeOutputPhase: async (event) => {
          ledger.recordPublicationPhase({
            runId,
            phase: event.phase,
            detail: JSON.stringify({
              currentPath: event.currentPath,
              workingPath: event.workingPath,
              archivedPath: event.archivedPath,
            }),
          })
        },
      })
      if (!published.ok || published.workingPath === undefined)
        throw new Error("Migration ready set reconciliation failed")
      publishedRoot = published.workingPath
    } else {
      if (manifest !== null) {
        const file = await open(`${generation}.json`, "wx", 0o600)
        try {
          await file.writeFile(JSON.stringify(manifest))
          await file.sync()
        } finally {
          await file.close()
        }
      }
      ledger.recordPublicationPhase({ runId, phase: "published", detail: generation })
    }
    const identity = await resolveRootIdentity(publishedRoot)
    ledger.commitWorkspaceMigration({
      runId,
      resetLabelKeys: [...incompatible].map(labelKeyFor),
      expected: stored,
      replacement: {
        ...stored,
        originalRoot: next.rootPath,
        originalRootIdentity: next.rootIdentity,
        currentRoot: publishedRoot,
        currentRootIdentity: identity,
        outputRoot,
        outputRootIdentity: identity,
      },
    })
    await ledger.createVerifiedBackup()
    return {
      kind: "migrated",
      workspaceId,
      currentRoot: publishedRoot,
      preservedRelativePaths: [...compatibleFields.keys()].sort(),
      resetRelativePaths: [...incompatible].sort(),
    }
  } catch {
    if (begun && ledger.getRun(runId)?.status === "pending") ledger.interruptRun(runId)
    return { kind: "recovery_required", evidencePath: generation }
  }
}
