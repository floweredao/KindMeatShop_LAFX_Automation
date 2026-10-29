import { randomUUID } from "node:crypto"
import { lstat } from "node:fs/promises"
import { join, relative } from "node:path"
import type {
  PatchedLabelOutputResult,
  WritePatchedLabelDirectoryInput,
} from "../../../src/patched-label-output.ts"
import { preparePatchedLabels } from "../../../src/patched-label-preparation.ts"
import { verifySourceSnapshot } from "../../../src/source-integrity.ts"
import type { HistoryCandidateChoice } from "../../../src/validation-plan.ts"
import type {
  DesktopSettings,
  DesktopValidationProgress,
  DesktopValidationRequest,
  DesktopValidationResult,
} from "./contracts.ts"
import {
  createManagedDirectory,
  finishManagedOperation,
  ManagedLabelError,
  managedBlocked,
  managedScan,
  prepareManagedBackup,
} from "./managed-label-backups.ts"
import { openManagedLabelStore } from "./managed-label-store.ts"
import { listTemplateCandidates, registerTemplateLabels } from "./managed-label-templates.ts"
import { prepareProvenanceValidation } from "./provenance-validation.ts"
import {
  skippedLabelPlan,
  stagedValidationRequest,
  withSkippedLabels,
} from "./provenance-validation-desktop.ts"
import { provenanceBlockedMessage } from "./provenance-validation-lifecycle.ts"
import type { DesktopValidationDependencies } from "./validation-adapter.ts"

/** A label staff marked read-only (no owner write bit; the Windows read-only attribute) is left alone. */
async function isReadOnlyLabel(path: string): Promise<boolean> {
  return ((await lstat(path)).mode & 0o200) === 0
}

export function labelCheckReporter(
  reportProgress: (progress: DesktopValidationProgress) => void,
): (completed: number, total: number) => void {
  return (completed, total) => reportProgress({ completed, stage: "checking", total })
}

export async function runManagedDesktopValidation(
  settings: DesktopSettings,
  request: DesktopValidationRequest,
  dependencies: DesktopValidationDependencies,
  runStaged: (
    settings: DesktopSettings,
    request: DesktopValidationRequest,
    dependencies: DesktopValidationDependencies,
  ) => Promise<DesktopValidationResult>,
): Promise<DesktopValidationResult> {
  const provenance = dependencies.provenance
  const managed = dependencies.managed
  const gateway = dependencies.historyGateway
  if (provenance === undefined || managed === undefined || gateway === undefined)
    return {
      kind: "blocked",
      reason: "managed_dependencies_missing",
      message: "라벨 관리 저장소를 준비하지 못했습니다.",
    }
  try {
    const openStore = () =>
      openManagedLabelStore({
        activeRoot: settings.labelFolder,
        appStatePath: managed.appStatePath,
        dataRoot: managed.dataRoot,
        ledger: provenance.ledger,
      })
    let store = await openStore()
    // Labels staff added after the first registration become their own baseline on the next
    // run instead of being skipped (2026-10-29 owner decision).
    if (store.ledger.getActiveBaseline(store.workspaceId) !== null) {
      const added = (await listTemplateCandidates(store)).filter(
        (candidate) => candidate.kind === "new",
      )
      if (added.length > 0) {
        await registerTemplateLabels(store, added)
        store = await openStore()
      }
    }
    const runId = randomUUID()
    const stagingParentPath = join(store.storeRoot, "staging")
    await createManagedDirectory(stagingParentPath)
    const historyChoices =
      request.historyChoices === undefined
        ? undefined
        : new Map<string, HistoryCandidateChoice>(
            request.historyChoices.map(({ relativePath, ...choice }) => [relativePath, choice]),
          )
    const reportProgress = dependencies.reportProgress
    const session = await prepareProvenanceValidation({
      ledger: provenance.ledger,
      ...(reportProgress === undefined
        ? {}
        : { reportLabelCheck: labelCheckReporter(reportProgress) }),
      roots: {
        workspaceId: store.workspaceId,
        currentMembership: "authoritative",
        originalRoot: store.templateRoot,
        currentRoot: store.activeRoot,
        outputRoot: join(store.storeRoot, "output"),
        stagingParentPath,
      },
      runId,
      selection:
        request.mode === "bulk"
          ? {
              kind: "bulk",
              listedRelativePaths: request.listedLabelPaths,
              excludedRelativePaths: request.excludedLabelPaths,
            }
          : {
              kind: "individual",
              labelPath: join(
                store.templateRoot,
                relative(settings.labelFolder, request.labelPath),
              ),
            },
      sources: {
        historyGateway: gateway,
        inventoryWorkbook: settings.inventoryWorkbook,
        mappingBindings: dependencies.mappingBindings ?? [],
        ...(historyChoices === undefined ? {} : { xlsxHistoryChoices: historyChoices }),
        ...(request.historyCorrection === undefined
          ? {}
          : {
              appCorrections: new Map([
                [request.historyCorrection.relativePath, request.historyCorrection.historyNumber],
              ]),
            }),
      },
    })
    if (session.kind === "blocked")
      return {
        kind: "blocked",
        reason: session.reason,
        message: provenanceBlockedMessage(session.reason, session.issue, session.failures),
        ...(session.failures === undefined ? {} : { failures: session.failures }),
      }
    if (session.kind === "history_review_required") {
      await session.cleanup()
      return {
        kind: "history_review_required",
        items: session.items,
        reason: "history_review_required",
        message: "라벨 이력번호 변경을 확인해야 합니다.",
      }
    }
    if (session.kind === "mapping_required") return session
    if (session.kind === "history_choice_required")
      return {
        ...session,
        message: "도축기간이 같거나 겹치는 XLSX 이력번호를 선택하세요.",
      }
    let published = false
    const readOnlyFailures: {
      readonly reason: "label_read_only"
      readonly relativePath: string
    }[] = []
    const publishVerifiedPlan = async (
      plan: WritePatchedLabelDirectoryInput,
    ): Promise<PatchedLabelOutputResult> => {
      const preparedPlan = await preparePatchedLabels(plan)
      if (!preparedPlan.ok) return preparedPlan
      const writable: (typeof preparedPlan.labels)[number][] = []
      for (const label of preparedPlan.labels) {
        if (await isReadOnlyLabel(join(store.activeRoot, ...label.relativePath.split("/"))))
          readOnlyFailures.push({ reason: "label_read_only", relativePath: label.relativePath })
        else writable.push(label)
      }
      const prepared = { ...preparedPlan, labels: writable }
      if (prepared.labels.length === 0)
        return {
          ok: true,
          currentPath: null,
          archivedPath: null,
          archivedCount: 0,
          copiedCount: 0,
          editedCount: 0,
          failedFiles: prepared.failedFiles,
          modifiedFiles: [],
          readyFiles: [],
        }
      if (plan.sourceSnapshot === undefined)
        throw new ManagedLabelError("source_snapshot_missing", store.activeRoot)
      const verified = await verifySourceSnapshot(plan.sourceRootPath, plan.sourceSnapshot)
      if (!verified.ok || !(await session.verifyExternalSources()).ok)
        return { ok: false, error: { kind: "source_changed", source: "labels" } }
      reportProgress?.({ completed: 0, stage: "saving", total: prepared.labels.length })
      const labels = await managedScan(store.activeRoot)
      const transaction = await prepareManagedBackup(store, {
        operationId: runId,
        reason: "validation",
        labels,
        replacements: prepared.labels.map(({ relativePath, bytes }) => ({ relativePath, bytes })),
      })
      const paths = prepared.labels.map((label) => label.relativePath)
      try {
        // The backup is durable, then sources are checked again immediately before mutation.
        if (
          !(await session.verifyExternalSources()).ok ||
          !(await verifySourceSnapshot(plan.sourceRootPath, plan.sourceSnapshot)).ok
        )
          throw new ManagedLabelError("source_changed", store.activeRoot)
        await session.observeOutputPhase({
          phase: "prepared",
          currentPath: store.activeRoot,
          workingPath: store.activeRoot,
          archivedPath: null,
          modifiedFiles: paths,
        })
        const applied = await transaction.apply()
        if (!applied.ok)
          throw new ManagedLabelError(applied.error.reason, applied.error.operationPath)
        await session.observeOutputPhase({
          phase: "published",
          currentPath: store.activeRoot,
          workingPath: store.activeRoot,
          archivedPath: null,
          modifiedFiles: paths,
        })
        const settlement = await session.settle({
          kind: "published",
          currentPath: store.activeRoot,
          relativePaths: paths,
        })
        // The DB fact decides recovery even if a later backup/marker write failed.
        if (settlement.kind !== "committed" && store.ledger.getRun(runId)?.status !== "committed")
          throw new ManagedLabelError(
            "managed_settlement_failed",
            transaction.receipt.operationPath,
          )
        await finishManagedOperation(store, transaction)
        published = true
        return {
          ok: true,
          currentPath: store.activeRoot,
          archivedPath: null,
          archivedCount: 0,
          copiedCount: 0,
          editedCount: paths.length,
          failedFiles: prepared.failedFiles,
          modifiedFiles: paths,
          readyFiles: paths,
        }
      } catch (error) {
        await finishManagedOperation(store, transaction)
        throw error
      }
    }
    try {
      const plan = skippedLabelPlan(request, settings.labelFolder, session.skippedLabels)
      const staged = stagedValidationRequest(
        plan.kind === "run" ? plan.request : request,
        settings.labelFolder,
        session.labelFolder,
      )
      const stagedResult =
        plan.kind === "skip"
          ? plan.result
          : await runStaged(
              { ...settings, archiveDirectory: "", outputDirectory: store.storeRoot },
              {
                ...staged,
                ...(request.historyChoices === undefined
                  ? {}
                  : { historyChoices: request.historyChoices }),
              },
              {
                historyGateway: session.historyGateway,
                manufacturingDate: dependencies.manufacturingDate,
                sessionId: dependencies.sessionId,
                provenanceSession: session,
                publishVerifiedPlan,
                ...(dependencies.mappingBindings === undefined
                  ? {}
                  : { mappingBindings: dependencies.mappingBindings }),
              },
            )
      const result = withSkippedLabels(
        plan.kind === "skip" ? stagedResult : withSkippedLabels(stagedResult, readOnlyFailures),
        plan.kind === "skip" ? [] : session.skippedLabels,
      )
      if (!published && provenance.ledger.getRun(runId)?.status === "pending") {
        const settled = await session.settle({
          kind: result.kind === "completed" ? "no_output" : "failed",
        })
        if (result.kind === "completed" && settled.kind !== "committed")
          throw new ManagedLabelError("managed_settlement_failed", store.storeRoot)
      }
      return result.kind === "completed" && !published
        ? { ...result, outputPath: null, readyFiles: [], editedCount: 0 }
        : result
    } finally {
      if (provenance.ledger.getRun(runId)?.status === "pending")
        provenance.ledger.interruptRun(runId)
      await session.cleanup()
    }
  } catch (error) {
    return managedBlocked(error)
  }
}
