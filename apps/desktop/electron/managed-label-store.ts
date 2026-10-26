import { randomUUID } from "node:crypto"
import { realpath } from "node:fs/promises"
import { join } from "node:path"
import { managedReadImage } from "../../../src/managed-label-journal.ts"
import { canonicalizePotentialPath, pathsOverlap } from "../../../src/patched-label-path-safety.ts"
import {
  copyManagedLabels,
  createManagedDirectory,
  finishManagedOperation,
  ManagedLabelError,
  type ManagedLabelStore,
  managedScan,
  prepareManagedBackup,
  recoverManagedOperations,
} from "./managed-label-backups.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import { labelKeyFor, workspaceIdFor } from "./provenance-validation-observations.ts"
import { overlayRoot } from "./provenance-validation-workspace.ts"

export type ManagedLabelStoreInput = {
  readonly activeRoot: string
  readonly appStatePath: string
  readonly dataRoot: string
  readonly ledger: ProvenanceLedger
}

/** Read-only lookup for the backup panel; never enrolls, migrates, recovers, or creates directories. */
export async function findManagedLabelStore(
  input: ManagedLabelStoreInput,
): Promise<ManagedLabelStore | null> {
  if (input.activeRoot.trim() === "") return null
  const active = await overlayRoot(input.activeRoot)
  const activeRoot = active?.rootPath ?? (await canonicalizePotentialPath(input.activeRoot))
  const stored = input.ledger.getWorkspaceForOriginalRoot(activeRoot)
  if (stored === null) return null
  const storeRoot = join(await canonicalizePotentialPath(input.dataRoot), stored.id)
  if (!pathsOverlap(storeRoot, stored.originalRoot)) return null
  return {
    activeRoot,
    // A folder replaced at the same path is still the live label folder; the next managed open
    // re-binds it. Only a missing folder makes the active side unavailable.
    activeUnavailable: active === null,
    appStatePath: input.appStatePath,
    ledger: input.ledger,
    storeRoot,
    templateRoot: stored.originalRoot,
    workspaceId: stored.id,
  }
}

/** Main supplies dataRoot. No renderer-selected output or archive path participates. */
export async function openManagedLabelStore(
  input: ManagedLabelStoreInput,
): Promise<ManagedLabelStore> {
  const active = await overlayRoot(input.activeRoot)
  if (active === null) throw new ManagedLabelError("active_root_unavailable", input.activeRoot)
  const activeRoot = active.rootPath
  await createManagedDirectory(input.dataRoot)
  const dataRoot = await realpath(input.dataRoot)
  if (pathsOverlap(activeRoot, dataRoot))
    throw new ManagedLabelError("managed_root_overlaps_labels", dataRoot)
  const stored = input.ledger.getWorkspaceForOriginalRoot(activeRoot)
  const workspaceId = stored?.id ?? workspaceIdFor(activeRoot)
  const storeRoot = join(dataRoot, workspaceId)
  await createManagedDirectory(storeRoot)
  const context: ManagedLabelStore = {
    activeRoot,
    appStatePath: input.appStatePath,
    ledger: input.ledger,
    storeRoot,
    templateRoot: stored?.originalRoot ?? activeRoot,
    workspaceId,
  }
  await recoverManagedOperations(context)
  if (stored !== null && pathsOverlap(storeRoot, stored.originalRoot)) {
    // Staff may replace or re-copy the label folder at its path. The configured folder is the live
    // label folder, and every label is still audited against the application-managed template, so
    // the workspace follows it instead of stopping. Changes during one run are checked separately.
    if (
      stored.currentRoot !== active.rootPath ||
      stored.currentRootIdentity !== active.rootIdentity
    )
      input.ledger.rebindManagedActiveRoot({
        workspaceId,
        expected: {
          currentRoot: stored.currentRoot,
          currentRootIdentity: stored.currentRootIdentity,
        },
        replacement: { currentRoot: active.rootPath, currentRootIdentity: active.rootIdentity },
      })
    return context
  }
  const original = stored === null ? active : await overlayRoot(stored.originalRoot)
  const latest = stored === null ? active : await overlayRoot(stored.currentRoot)
  if (
    original === null ||
    latest === null ||
    (stored !== null &&
      (original.rootIdentity !== stored.originalRootIdentity ||
        latest.rootIdentity !== stored.currentRootIdentity))
  )
    throw new ManagedLabelError(
      "legacy_current_unavailable",
      stored?.currentRoot ?? active.rootPath,
    )
  const scannedOriginals = await managedScan(original.rootPath)
  const current = await managedScan(latest.rootPath)
  const labels = await managedScan(active.rootPath)
  // The legacy original root is the staff's own label folder, so staff may have added or removed
  // labels there after the first run. A label without original evidence is left out of the
  // template and is skipped until it is registered. A removed label keeps its legacy working copy
  // in the template, so it is skipped as deleted and never recreated.
  let originals = scannedOriginals
  let templateLabels = scannedOriginals
  if (stored !== null) {
    const baseline = input.ledger.getActiveBaseline(workspaceId)
    if (baseline === null && stored.currentRoot !== stored.originalRoot)
      throw new ManagedLabelError("legacy_baseline_missing", latest.rootPath)
    if (baseline !== null) {
      const originalEvidence = new Map(
        baseline.observations
          .filter((item) => item.role === "original")
          .map((item) => [item.relativePath, item]),
      )
      const currentEvidence = new Map(
        baseline.observations
          .filter((item) => item.role === "field_current")
          .map((item) => [item.relativePath, item]),
      )
      originals = scannedOriginals.filter((label) => originalEvidence.has(label.relativePath))
      const originalPaths = new Set(originals.map((label) => label.relativePath))
      const removed = current.filter(
        (label) =>
          originalEvidence.has(label.relativePath) && !originalPaths.has(label.relativePath),
      )
      if (
        originals.length + removed.length !== originalEvidence.size ||
        originals.some(
          (label) => originalEvidence.get(label.relativePath)?.contentSha256 !== label.sha256,
        )
      )
        throw new ManagedLabelError("legacy_original_changed", original.rootPath)
      if (
        current.some(
          (label) =>
            (currentEvidence.get(label.relativePath) ?? originalEvidence.get(label.relativePath))
              ?.contentSha256 !== label.sha256,
        )
      )
        throw new ManagedLabelError("legacy_current_changed", latest.rootPath)
      templateLabels = [...originals, ...removed]
    }
  }
  const operationId = randomUUID()
  const templateRoot = join(storeRoot, "templates", operationId)
  await copyManagedLabels(templateLabels, templateRoot)
  const template = await overlayRoot(templateRoot)
  if (template === null) throw new ManagedLabelError("template_copy_failed", templateRoot)
  const workspace = {
    id: workspaceId,
    originalRoot: template.rootPath,
    originalRootIdentity: template.rootIdentity,
    currentRoot: active.rootPath,
    currentRootIdentity: active.rootIdentity,
    outputRoot: storeRoot,
    outputRootIdentity: active.rootIdentity,
  }
  if (stored === null) {
    input.ledger.createWorkspace({
      ...workspace,
      originalRoot: active.rootPath,
      originalRootIdentity: active.rootIdentity,
    })
  }
  input.ledger.beginRun({ id: operationId, workspaceId })
  if (input.ledger.getActiveBaseline(workspaceId) === null) {
    input.ledger.recordObservations(
      operationId,
      originals.map((label) => ({
        byteLength: label.size,
        contentSha256: label.sha256,
        labelKey: labelKeyFor(label.relativePath),
        relativePath: label.relativePath,
        role: "original",
      })),
    )
  }
  const activeHashes = new Map(labels.map((label) => [label.relativePath, label.sha256]))
  const replacements = await Promise.all(
    current
      // A label staff removed stays removed: only labels still in the active folder are replaced.
      .filter((label) => {
        const activeHash = activeHashes.get(label.relativePath)
        return activeHash !== undefined && activeHash !== label.sha256
      })
      .map(async (label) => ({
        relativePath: label.relativePath,
        bytes: await managedReadImage(label.absolutePath, {
          sha256: label.sha256,
          size: label.size,
        }),
      })),
  )
  const transaction = await prepareManagedBackup(context, {
    operationId,
    reason: "migration",
    labels,
    replacements,
  })
  try {
    const applied = await transaction.apply()
    if (!applied.ok) throw new ManagedLabelError(applied.error.reason, applied.error.operationPath)
    input.ledger.enrollManagedWorkspace({
      runId: operationId,
      workspace,
      activeRoot: active.rootPath,
    })
    await finishManagedOperation(context, transaction)
  } catch (error) {
    await finishManagedOperation(context, transaction)
    if (input.ledger.getRun(operationId)?.status === "pending") input.ledger.failRun(operationId)
    throw error
  }
  return { ...context, templateRoot }
}
