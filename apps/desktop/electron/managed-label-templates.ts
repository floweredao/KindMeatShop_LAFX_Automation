import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import {
  copyManagedLabels,
  ManagedLabelError,
  type ManagedLabelStore,
  managedScan,
} from "./managed-label-backups.ts"
import {
  classifyByteAudit,
  labelKeyFor,
  readLabelBytes,
  structuralFingerprintOf,
} from "./provenance-validation-observations.ts"
import { overlayRoot } from "./provenance-validation-workspace.ts"

export type TemplateCandidate = {
  readonly kind: "changed" | "new"
  readonly relativePath: string
  readonly sha256: string
}

/** Labels in the live folder that the registered template does not cover as they are now. */
export async function listTemplateCandidates(
  store: ManagedLabelStore,
): Promise<readonly TemplateCandidate[]> {
  const template = new Map(
    (await managedScan(store.templateRoot)).map((label) => [label.relativePath, label]),
  )
  const candidates: TemplateCandidate[] = []
  for (const label of await managedScan(store.activeRoot)) {
    const registered = template.get(label.relativePath)
    if (registered === undefined) {
      candidates.push({ kind: "new", relativePath: label.relativePath, sha256: label.sha256 })
      continue
    }
    if (registered.sha256 === label.sha256) continue
    const [original, current] = await Promise.all([
      readLabelBytes(registered.absolutePath),
      readLabelBytes(label.absolutePath),
    ])
    if (original === null || current === null)
      throw new ManagedLabelError("template_candidate_unreadable", label.absolutePath)
    if (classifyByteAudit(original, current) === "unsafe")
      candidates.push({ kind: "changed", relativePath: label.relativePath, sha256: label.sha256 })
  }
  return candidates.sort((left, right) =>
    left.relativePath.localeCompare(right.relativePath, "ko-KR"),
  )
}

export async function registerTemplateLabels(
  store: ManagedLabelStore,
  requested: readonly { readonly relativePath: string; readonly sha256: string }[],
): Promise<readonly TemplateCandidate[]> {
  const candidates = await listTemplateCandidates(store)
  const selected = requested.map((request) =>
    candidates.find(
      (candidate) =>
        candidate.relativePath === request.relativePath && candidate.sha256 === request.sha256,
    ),
  )
  if (
    selected.length === 0 ||
    new Set(requested.map((request) => request.relativePath)).size !== requested.length ||
    selected.some((candidate) => candidate === undefined)
  )
    throw new ManagedLabelError("template_candidates_changed", store.activeRoot)
  const chosen = selected.filter((candidate) => candidate !== undefined)
  const baseline = store.ledger.getActiveBaseline(store.workspaceId)
  if (baseline === null) throw new ManagedLabelError("template_baseline_missing", store.storeRoot)
  const chosenPaths = new Set(chosen.map((candidate) => candidate.relativePath))
  const runId = randomUUID()
  const templateRoot = join(store.storeRoot, "templates", runId)
  // A new version directory: the previous template stays byte-for-byte as it was.
  await copyManagedLabels(
    [
      ...(await managedScan(store.templateRoot)).filter(
        (label) => !chosenPaths.has(label.relativePath),
      ),
      ...(await managedScan(store.activeRoot)).filter((label) =>
        chosen.some(
          (candidate) =>
            candidate.relativePath === label.relativePath && candidate.sha256 === label.sha256,
        ),
      ),
    ],
    templateRoot,
  )
  const template = await overlayRoot(templateRoot)
  if (template === null) throw new ManagedLabelError("template_copy_failed", templateRoot)
  const labels = []
  for (const candidate of chosen) {
    const bytes = await readLabelBytes(
      join(template.rootPath, ...candidate.relativePath.split("/")),
    )
    if (bytes === null) throw new ManagedLabelError("template_copy_failed", templateRoot)
    labels.push({
      byteLength: bytes.byteLength,
      contentSha256: candidate.sha256,
      historyNumber: locateLafxHistoryNumber(bytes)?.toString() ?? null,
      kind: candidate.kind,
      labelKey: labelKeyFor(candidate.relativePath),
      relativePath: candidate.relativePath,
      structuralFingerprint: structuralFingerprintOf(bytes),
    })
  }
  store.ledger.beginRun({ id: runId, parentRunId: baseline.run.id, workspaceId: store.workspaceId })
  try {
    store.ledger.registerManagedTemplate({
      runId,
      workspaceId: store.workspaceId,
      expectedOriginalRoot: store.templateRoot,
      originalRoot: template.rootPath,
      originalRootIdentity: template.rootIdentity,
      labels,
    })
  } catch (error) {
    store.ledger.failRun(runId)
    throw error
  }
  return chosen
}

export async function undoTemplateRegistration(
  store: ManagedLabelStore,
): Promise<readonly string[]> {
  const version = store.ledger.getLatestTemplateVersion(store.workspaceId)
  if (version === null || version.originalRoot !== store.templateRoot)
    throw new ManagedLabelError("template_registration_missing", store.storeRoot)
  const previous = await overlayRoot(version.previousOriginalRoot)
  if (previous === null || previous.rootIdentity !== version.previousOriginalRootIdentity)
    throw new ManagedLabelError("previous_template_unavailable", version.previousOriginalRoot)
  const runId = randomUUID()
  store.ledger.beginRun({ id: runId, workspaceId: store.workspaceId })
  try {
    store.ledger.undoManagedTemplate({ runId, workspaceId: store.workspaceId })
  } catch (error) {
    store.ledger.failRun(runId)
    throw error
  }
  return version.labels.map((label) => label.relativePath)
}
