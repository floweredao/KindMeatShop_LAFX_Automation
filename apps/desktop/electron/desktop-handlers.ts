import { createHash, randomUUID } from "node:crypto"
import { stat } from "node:fs/promises"
import { join, relative, resolve, sep } from "node:path"
import type { ProductMappingBinding } from "../../../src/product-mapping.ts"
import { createAppStateStore, type PersistedAppState } from "./app-state-store.ts"
import type {
  DesktopCompletedValidationResult,
  DesktopCompletionHistoryEntry,
  DesktopLabelBackupList,
  DesktopLabelRestoreResult,
  DesktopLedgerLabelMap,
  DesktopOpenFolderResult,
  DesktopSettings,
  DesktopSnapshot,
  DesktopSplitLabelFolderResult,
  DesktopTemplateCandidateList,
  DesktopTemplateRegistrationResult,
  DesktopValidationProgress,
  DesktopValidationRequest,
  DesktopValidationResult,
  DesktopWorkspaceMigrationResult,
  DesktopWorkspaceSnapshot,
} from "./contracts.ts"
import { verifyCorrectionOutcome } from "./correction-outcome.ts"
import {
  parseCompletionEntryId,
  parseDesktopValidationRequest,
  parseExcludedLabelPaths,
  parseLabelExceptionRequest,
  parseLegacyMappingLabel,
  parseOpenSourceFileRequest,
  parseProductLinkRequest,
  parseRelativeLabelPath,
  parseWorkspaceMigrationRequest,
} from "./ipc-contract.ts"
import { parseDesktopLabelRestoreRequest } from "./label-backup-ipc.ts"
import {
  listTemplateCandidateResult,
  parseTemplateRegistrationRequest,
  registerTemplateResult,
  undoTemplateResult,
} from "./label-template-ipc.ts"
import { readLedgerLabelMap } from "./ledger-label-map.ts"
import {
  listManagedBackups,
  managedBlocked,
  restoreManagedBackup,
} from "./managed-label-backups.ts"
import { findManagedLabelStore, openManagedLabelStore } from "./managed-label-store.ts"
import { openOutputFolder } from "./output-folder.ts"
import { readProductLinkCandidates } from "./product-link-candidates.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import type { DesktopOperationGate } from "./provenance-validation-desktop.ts"
import {
  migrateProvenanceWorkspace,
  type WorkspaceMigrationResult,
} from "./provenance-workspace-migration.ts"
import { readDesktopSettings } from "./settings-store.ts"
import {
  hasSplitLabelFolders,
  openSplitLabelFolders,
  type SplitLabelFolderInvocation,
} from "./split-label-folders.ts"
import {
  createDesktopValidationDependencies,
  type DesktopValidationDependencies,
  runDesktopValidation,
} from "./validation-adapter.ts"
import { resolveWorkspaceIdentity, type WorkspaceIdentity } from "./workspace-identity.ts"

export type WorkspaceMigrationHelper = (input: {
  readonly archiveDirectory: string
  readonly fromWorkspaceId: string
  readonly ledger: ProvenanceLedger
  readonly mode: "relocation" | "template_revision"
  readonly outputDirectory: string
  readonly toLabelFolder: string
}) => Promise<WorkspaceMigrationResult>

export type DesktopHandlerDependencies = {
  readonly appStatePath: string
  readonly managedDataDirectory?: string
  readonly gate: DesktopOperationGate
  readonly ledger: () => ProvenanceLedger | null
  readonly ledgerRecoveryReason: () => string | null
  /** Electron `shell.openPath`: empty string on success, otherwise an error message. */
  readonly openPath: (targetPath: string) => Promise<string>
  readonly platform: NodeJS.Platform
  readonly runPowerShell: (invocation: SplitLabelFolderInvocation) => Promise<boolean>
  readonly runValidation?: typeof runDesktopValidation
  readonly settingsPath: string
  readonly stagingParentPath: string
  readonly validationDependencies?: (settings: DesktopSettings) => DesktopValidationDependencies
  /** `null` hides the migration action entirely; production injects the provenance helper. */
  readonly workspaceMigration: WorkspaceMigrationHelper | null
}

/** Production adapter over the provenance lane's verified relocation/revision helper. */
export const provenanceWorkspaceMigration: WorkspaceMigrationHelper = (input) =>
  migrateProvenanceWorkspace({
    ...(input.archiveDirectory.trim() === "" ? {} : { archiveDirectory: input.archiveDirectory }),
    ledger: input.ledger,
    mode: input.mode,
    newOriginalRoot: input.toLabelFolder,
    outputDirectory: input.outputDirectory,
    workspaceId: input.fromWorkspaceId,
  })

const missingWorkspaceMessage =
  "설정에서 라벨 폴더를 선택하면 예외 라벨과 상품 연결을 관리할 수 있습니다."
const unreadableWorkspaceMessage =
  "원본 라벨 폴더를 찾을 수 없어 작업공간을 확인할 수 없습니다. 설정에서 라벨 폴더를 다시 선택하세요."
const historyPersistenceWarning =
  "라벨 수정은 완료했지만 완료 내역을 저장하지 못했습니다. 생성된 파일은 그대로 유지됩니다."

function completionEntry(entry: PersistedAppState["completionHistory"][number]) {
  return {
    ...entry,
    result: { ...entry.result, kind: "completed" },
  } satisfies DesktopCompletionHistoryEntry
}

export function explicitBindings(
  state: PersistedAppState,
  workspaceId: string,
): readonly ProductMappingBinding[] {
  return state.productLinks
    .filter((link) => link.workspaceId === workspaceId)
    .map((link) => ({
      label: {
        partName: link.label.partName,
        relativePath: link.label.relativePath,
        species: link.label.species,
      },
      mode: "explicit_product_link",
      target: link.target,
      workspaceId,
    }))
}

function migrationMessage(result: WorkspaceMigrationResult): DesktopWorkspaceMigrationResult {
  switch (result.kind) {
    case "migrated":
      return {
        kind: "migrated",
        message: `이전 작업공간의 검증 이력 ${result.preservedRelativePaths.length}개를 이 라벨 폴더로 옮겼습니다.`,
        preservedRelativePaths: result.preservedRelativePaths,
        workspaceId: result.workspaceId,
      }
    case "recovery_required":
      return {
        kind: "blocked",
        message: `작업공간 이전을 마치지 못했습니다. 다음 폴더를 보존했습니다: ${result.evidencePath}`,
        reason: "recovery_required",
      }
    case "blocked": {
      const messages = {
        incompatible_labels:
          "이전 작업공간과 내용이 다른 라벨이 있어 이력을 옮기지 않았습니다. 아래 라벨을 확인하세요.",
        source_changed:
          "라벨 파일이 확인 중에 바뀌어 작업공간 이전을 중단했습니다. 다시 시도하세요.",
        unknown_workspace: "이전 작업공간의 이력 원장 기록을 찾을 수 없습니다.",
        unverified_baseline: "이전 작업공간에 검증된 완료 기록이 없어 옮길 이력이 없습니다.",
        wrong_root: "선택한 라벨 폴더나 이전 작업 폴더를 검증할 수 없어 이전하지 않았습니다.",
      } as const satisfies Record<typeof result.reason, string>
      return {
        kind: "blocked",
        message: messages[result.reason],
        reason: result.reason,
        ...(result.relativePaths === undefined ? {} : { relativePaths: result.relativePaths }),
      }
    }
    default: {
      const unreachable: never = result
      return unreachable
    }
  }
}

export function createDesktopHandlers(dependencies: DesktopHandlerDependencies) {
  const store = () => createAppStateStore(dependencies.appStatePath)
  const settings = () => readDesktopSettings(dependencies.settingsPath)
  const runValidation = dependencies.runValidation ?? runDesktopValidation
  const validationDependencies =
    dependencies.validationDependencies ?? createDesktopValidationDependencies

  async function withConfigurationMutation<T>(action: () => Promise<T>): Promise<T> {
    if (dependencies.gate.running) throw new Error("A label operation is in progress")
    dependencies.gate.running = true
    try {
      return await action()
    } finally {
      dependencies.gate.running = false
    }
  }

  async function managedStore() {
    const ledger = dependencies.ledger()
    if (ledger === null || dependencies.managedDataDirectory === undefined)
      throw new Error("Managed label storage is unavailable")
    const current = await settings()
    return openManagedLabelStore({
      activeRoot: current.labelFolder,
      appStatePath: dependencies.appStatePath,
      dataRoot: dependencies.managedDataDirectory,
      ledger,
    })
  }

  async function identity(current: DesktopSettings): Promise<WorkspaceIdentity | null> {
    return resolveWorkspaceIdentity(current.labelFolder, dependencies.ledger())
  }

  async function workspaceSnapshot(
    current: DesktopSettings,
    state: PersistedAppState,
  ): Promise<DesktopWorkspaceSnapshot> {
    const resolved = await identity(current)
    if (resolved === null) {
      return {
        kind: "unavailable",
        message:
          current.labelFolder.trim() === "" ? missingWorkspaceMessage : unreadableWorkspaceMessage,
      }
    }
    const ledger = dependencies.ledger()
    const hasHistory = (workspaceId: string) =>
      (ledger !== null && ledger.getWorkspace(workspaceId) !== null) ||
      state.completionHistory.some((entry) => entry.workspaceId === workspaceId)
    return {
      autoExceptionReleases: state.autoExceptionReleases.filter(
        (entry) => entry.workspaceId === resolved.workspaceId,
      ),
      enrolled: ledger !== null && ledger.getWorkspace(resolved.workspaceId) !== null,
      exclusions: state.exclusions.filter((entry) => entry.workspaceId === resolved.workspaceId),
      kind: "ready",
      labelFolder: current.labelFolder,
      legacyMappings: state.mappings,
      migration: {
        available:
          dependencies.managedDataDirectory === undefined &&
          dependencies.workspaceMigration !== null &&
          ledger !== null,
        previousWorkspace:
          state.workspaces.find(
            (known) => known.workspaceId !== resolved.workspaceId && hasHistory(known.workspaceId),
          ) ?? null,
      },
      productLinks: state.productLinks.filter((link) => link.workspaceId === resolved.workspaceId),
      workspaceId: resolved.workspaceId,
    }
  }

  async function snapshot(): Promise<DesktopSnapshot> {
    const current = await settings()
    const state = await store().read()
    return {
      completionHistory: state.completionHistory.map(completionEntry),
      connection: { kind: "checking" },
      mappings: state.mappings,
      settings: current,
      workspace: await workspaceSnapshot(current, state),
    }
  }

  async function requireWorkspace(): Promise<{
    readonly current: DesktopSettings
    readonly resolved: WorkspaceIdentity
  }> {
    const current = await settings()
    const resolved = await identity(current)
    if (resolved === null) throw new Error("No workspace is available for the label folder")
    return { current, resolved }
  }

  async function findEntry(rawEntryId: unknown) {
    const entryId = parseCompletionEntryId(rawEntryId)
    if (entryId === null) return null
    const state = await store().read()
    return state.completionHistory.find((candidate) => candidate.id === entryId) ?? null
  }

  return {
    listLabelBackups: async (): Promise<DesktopLabelBackupList> => {
      try {
        const ledger = dependencies.ledger()
        if (ledger === null || dependencies.managedDataDirectory === undefined)
          return { kind: "unavailable", message: "라벨 백업 저장소를 사용할 수 없습니다." }
        const current = await readDesktopSettings(dependencies.settingsPath, "readonly")
        const existing = await findManagedLabelStore({
          activeRoot: current.labelFolder,
          appStatePath: dependencies.appStatePath,
          dataRoot: dependencies.managedDataDirectory,
          ledger,
        })
        return existing === null
          ? {
              kind: "ready",
              backups: [],
              authorityRevision: createHash("sha256")
                .update(resolve(current.labelFolder))
                .digest("hex"),
            }
          : await listManagedBackups(existing)
      } catch (error) {
        return { kind: "unavailable", message: managedBlocked(error).message }
      }
    },
    listTemplateCandidates: async (): Promise<DesktopTemplateCandidateList> => {
      const ledger = dependencies.ledger()
      if (ledger === null || dependencies.managedDataDirectory === undefined)
        return { kind: "unavailable", message: "라벨 기준 저장소를 사용할 수 없습니다." }
      try {
        const current = await readDesktopSettings(dependencies.settingsPath, "readonly")
        return await listTemplateCandidateResult(
          await findManagedLabelStore({
            activeRoot: current.labelFolder,
            appStatePath: dependencies.appStatePath,
            dataRoot: dependencies.managedDataDirectory,
            ledger,
          }),
        )
      } catch (error) {
        return { kind: "unavailable", message: managedBlocked(error).message }
      }
    },
    registerTemplateLabels: async (
      rawRequest: unknown,
    ): Promise<DesktopTemplateRegistrationResult> => {
      const request = parseTemplateRegistrationRequest(rawRequest)
      if (request === null)
        return {
          kind: "blocked",
          reason: "invalid_request",
          message: "등록 요청을 확인할 수 없습니다. 목록을 다시 불러오세요.",
        }
      if (dependencies.gate.running)
        return {
          kind: "blocked",
          reason: "validation_in_progress",
          message: "다른 라벨 작업이 진행 중입니다.",
        }
      return withConfigurationMutation(async () => {
        try {
          return await registerTemplateResult(await managedStore(), request)
        } catch (error) {
          return managedBlocked(error)
        }
      })
    },
    undoTemplateRegistration: async (): Promise<DesktopTemplateRegistrationResult> => {
      if (dependencies.gate.running)
        return {
          kind: "blocked",
          reason: "validation_in_progress",
          message: "다른 라벨 작업이 진행 중입니다.",
        }
      return withConfigurationMutation(async () => {
        try {
          return await undoTemplateResult(await managedStore())
        } catch (error) {
          return managedBlocked(error)
        }
      })
    },
    restoreLabelBackup: async (rawRequest: unknown): Promise<DesktopLabelRestoreResult> => {
      const request = parseDesktopLabelRestoreRequest(rawRequest)
      if (request === null)
        return {
          kind: "blocked",
          reason: "invalid_request",
          message: "백업 복원 요청을 확인할 수 없습니다.",
        }
      if (dependencies.gate.running)
        return {
          kind: "blocked",
          reason: "validation_in_progress",
          message: "다른 라벨 작업이 진행 중입니다.",
        }
      return withConfigurationMutation(async () => {
        try {
          return await restoreManagedBackup(await managedStore(), request)
        } catch (error) {
          return managedBlocked(error)
        }
      })
    },
    clearCompletionHistory: (): Promise<DesktopSnapshot> =>
      withConfigurationMutation(async () => {
        await store().clearCompletionHistory()
        return snapshot()
      }),
    migrateWorkspace: async (rawRequest: unknown): Promise<DesktopWorkspaceMigrationResult> => {
      const request = parseWorkspaceMigrationRequest(rawRequest)
      if (request === null) {
        return {
          kind: "blocked",
          message: "작업공간 이전 요청을 확인할 수 없습니다. 설정 화면을 다시 불러오세요.",
          reason: "invalid_request",
        }
      }
      const ledger = dependencies.ledger()
      if (
        dependencies.managedDataDirectory !== undefined ||
        dependencies.workspaceMigration === null ||
        ledger === null
      ) {
        return {
          kind: "blocked",
          message: "작업공간 이전 기능을 지금 사용할 수 없습니다. 이력 원장 상태를 확인하세요.",
          reason: "migration_unavailable",
        }
      }
      if (dependencies.gate.running) {
        return {
          kind: "blocked",
          message: "다른 라벨 검증이 진행 중입니다. 완료된 뒤 다시 시도하세요.",
          reason: "validation_in_progress",
        }
      }
      const current = await settings()
      dependencies.gate.running = true
      try {
        const result = await dependencies.workspaceMigration({
          archiveDirectory: current.archiveDirectory,
          fromWorkspaceId: request.fromWorkspaceId,
          ledger,
          mode: request.mode,
          outputDirectory: current.outputDirectory,
          toLabelFolder: current.labelFolder,
        })
        if (result.kind === "migrated") {
          await store().recordWorkspace({
            labelFolder: current.labelFolder,
            workspaceId: result.workspaceId,
          })
        }
        return migrationMessage(result)
      } finally {
        dependencies.gate.running = false
      }
    },
    openOutputFolder: async (rawEntryId: unknown): Promise<DesktopOpenFolderResult> => {
      const entry = await findEntry(rawEntryId)
      if (entry === null) {
        return {
          kind: "unavailable",
          message: "선택한 완료 내역을 찾을 수 없습니다. 목록을 다시 확인하세요.",
        }
      }
      if (entry.result.outputPath === null) {
        return {
          kind: "unavailable",
          message: "이 작업은 수정된 라벨이 없어 출력 폴더를 만들지 않았습니다.",
        }
      }
      return openOutputFolder(entry.result.outputPath, { openPath: dependencies.openPath })
    },
    openSplitLabelFolders: async (rawEntryId: unknown): Promise<DesktopSplitLabelFolderResult> => {
      const entryId = parseCompletionEntryId(rawEntryId)
      if (rawEntryId !== undefined && entryId === null) {
        return {
          kind: "unavailable",
          message: "완료 내역 번호를 확인할 수 없습니다. 목록을 다시 불러오세요.",
        }
      }
      const state = await store().read()
      const entry =
        entryId === null
          ? state.completionHistory[0]
          : state.completionHistory.find((candidate) => candidate.id === entryId)
      if (entry === undefined) {
        return {
          kind: "unavailable",
          message: "선택한 완료 내역을 찾을 수 없습니다. 목록을 다시 확인하세요.",
        }
      }
      return openSplitLabelFolders(entry.result.outputPath ?? "", {
        platform: dependencies.platform,
        runPowerShell: dependencies.runPowerShell,
      })
    },
    removeLegacyMapping: (rawLabel: unknown): Promise<DesktopSnapshot> =>
      withConfigurationMutation(async () => {
        const label = parseLegacyMappingLabel(rawLabel)
        if (label === null) throw new TypeError("Invalid legacy mapping label")
        await store().removeLegacyMapping(label)
        return snapshot()
      }),
    removeProductLink: (rawRelativePath: unknown): Promise<DesktopSnapshot> =>
      withConfigurationMutation(async () => {
        const relativePath = parseRelativeLabelPath(rawRelativePath)
        if (relativePath === null) throw new TypeError("Invalid product link path")
        const { resolved } = await requireWorkspace()
        await store().removeProductLink(resolved.workspaceId, relativePath)
        return snapshot()
      }),
    runValidation: async (
      rawRequest: unknown,
      reportProgress?: (progress: DesktopValidationProgress) => void,
    ): Promise<DesktopValidationResult> => {
      let request = parseDesktopValidationRequest(rawRequest)
      if (request === null) {
        return {
          kind: "blocked",
          message: "검증 범위나 예외 라벨 목록을 확인할 수 없습니다. 다시 선택하세요.",
          reason: "invalid_request",
        }
      }
      if (dependencies.gate.running) {
        return {
          kind: "blocked",
          message: "다른 라벨 검증이 진행 중입니다. 완료된 뒤 다시 시도하세요.",
          reason: "validation_in_progress",
        }
      }
      const ledger = dependencies.ledger()
      if (ledger === null) {
        return {
          kind: "blocked",
          message: "이력 원장을 복구해야 합니다. 앱 데이터 폴더의 원장 백업을 확인하세요.",
          reason: dependencies.ledgerRecoveryReason() ?? "provenance_recovery_required",
        }
      }
      dependencies.gate.running = true
      try {
        reportProgress?.({ completed: 0, stage: "preparing", total: 0 })
        const current = await settings()
        if (request.mode === "bulk" && request.historyCorrection !== undefined) {
          if (resolve(request.listedLabelFolder) !== resolve(current.labelFolder)) {
            return {
              kind: "blocked",
              reason: "label_folder_changed",
              message: "원본 라벨 폴더가 바뀌었습니다. 파일 목록을 다시 확인하세요.",
            }
          }
          request = {
            mode: "individual",
            labelPath: join(
              current.labelFolder,
              ...request.historyCorrection.relativePath.split("/"),
            ),
            historyCorrection: request.historyCorrection,
            ...(request.historyChoices === undefined
              ? {}
              : { historyChoices: request.historyChoices }),
          }
        }
        const resolved = await identity(current)
        if (resolved === null) {
          return {
            kind: "blocked",
            message: unreadableWorkspaceMessage,
            reason: "label_folder_failed",
          }
        }
        const appState = store()
        const state = await appState.read()
        const persistedExclusions = state.exclusions
          .filter((entry) => entry.workspaceId === resolved.workspaceId)
          .map((entry) => entry.relativePath)
        let effectiveRequest: DesktopValidationRequest = request
        let publicationExclusions: readonly string[] = persistedExclusions
        let recordedExclusions: readonly string[] | undefined
        if (request.mode === "bulk") {
          const listed = new Set(request.listedLabelPaths)
          const requested = new Set(request.excludedLabelPaths)
          const merged = [
            ...request.excludedLabelPaths,
            ...persistedExclusions.filter((path) => listed.has(path) && !requested.has(path)),
          ]
          effectiveRequest = { ...request, excludedLabelPaths: merged }
          publicationExclusions = [...new Set([...merged, ...persistedExclusions])]
          recordedExclusions = merged
        } else if (
          request.historyCorrection !== undefined ||
          dependencies.managedDataDirectory !== undefined
        ) {
          const target =
            request.historyCorrection?.relativePath ??
            relative(resolve(current.labelFolder), resolve(request.labelPath)).split(sep).join("/")
          if (persistedExclusions.includes(target)) {
            if (request.exclusionOverride !== true) {
              return {
                kind: "blocked",
                message:
                  "이 라벨은 설정에서 제외한 라벨입니다. 저장된 예외는 그대로 두고 이번 한 번만 정정하려면 확인이 필요합니다.",
                reason: "excluded_label_requires_override",
              }
            }
            publicationExclusions = persistedExclusions.filter((path) => path !== target)
          }
        }
        const result = await runValidation(current, effectiveRequest, {
          ...validationDependencies(current),
          ...(dependencies.managedDataDirectory === undefined
            ? {}
            : {
                managed: {
                  dataRoot: dependencies.managedDataDirectory,
                  appStatePath: dependencies.appStatePath,
                },
              }),
          excludedRelativePaths: publicationExclusions,
          mappingBindings: explicitBindings(state, resolved.workspaceId),
          ...(reportProgress === undefined ? {} : { reportProgress }),
          provenance: {
            currentRoot: null,
            ledger,
            stagingParentPath: dependencies.stagingParentPath,
          },
        })
        if (result.kind !== "completed") return result
        const { archivedOutputs = [], ...persistedResult } = result
        const correction =
          request.historyCorrection === undefined
            ? undefined
            : await verifyCorrectionOutcome(result, request.historyCorrection)
        const recorded: Omit<DesktopCompletedValidationResult, "kind"> & {
          readonly kind: "completed"
        } = {
          ...persistedResult,
          splitFoldersAvailable:
            dependencies.platform === "win32" &&
            result.outputPath !== null &&
            (await hasSplitLabelFolders(result.outputPath)),
          ...(recordedExclusions === undefined ? {} : { excludedLabelPaths: recordedExclusions }),
          ...(correction === undefined ? {} : { correction }),
        }
        try {
          if (archivedOutputs.length > 0) {
            await appState.relocateCompletionOutputs(archivedOutputs)
          }
          reportProgress?.({ completed: 0, stage: "recording", total: 0 })
          const completionEntryId = randomUUID()
          const { kind: _kind, ...storedResult } = recorded
          await appState.appendCompletion({
            archivedPath: storedResult.archivedPath ?? null,
            completedAt: new Date().toISOString(),
            id: completionEntryId,
            mode: request.mode,
            result: storedResult,
            workspaceId: resolved.workspaceId,
          })
          await appState.recordWorkspace({
            labelFolder: current.labelFolder,
            workspaceId: resolved.workspaceId,
          })
          return { ...recorded, completionEntryId }
        } catch {
          return { ...recorded, historyPersistenceWarning }
        }
      } finally {
        dependencies.gate.running = false
      }
    },
    saveExcludedLabels: (rawRelativePaths: unknown): Promise<DesktopSnapshot> =>
      withConfigurationMutation(async () => {
        const relativePaths = parseExcludedLabelPaths(rawRelativePaths)
        if (relativePaths === null) throw new TypeError("Invalid excluded label paths")
        const { current, resolved } = await requireWorkspace()
        const appState = store()
        await appState.replaceExclusions(resolved.workspaceId, relativePaths)
        await appState.recordWorkspace({
          labelFolder: current.labelFolder,
          workspaceId: resolved.workspaceId,
        })
        return snapshot()
      }),
    saveLabelException: (rawRequest: unknown): Promise<DesktopSnapshot> =>
      withConfigurationMutation(async () => {
        const request = parseLabelExceptionRequest(rawRequest)
        if (request === null) throw new TypeError("Invalid label exception request")
        const { current, resolved } = await requireWorkspace()
        const appState = store()
        if (request.action === "keep_excluded") {
          await appState.renewExclusion(resolved.workspaceId, request.relativePath)
        } else {
          // Main reads the time itself, so the release always names the file as it is now.
          const modified = await stat(join(current.labelFolder, ...request.relativePath.split("/")))
          if (!modified.isFile()) throw new TypeError("Label is not a file")
          await appState.releaseAutoException(
            resolved.workspaceId,
            request.relativePath,
            modified.mtime.toISOString(),
          )
        }
        return snapshot()
      }),
    getLedgerLabelMap: async (): Promise<DesktopLedgerLabelMap> => {
      try {
        const { current, resolved } = await requireWorkspace()
        const state = await store().read("readonly")
        return await readLedgerLabelMap(
          current,
          resolved.workspaceId,
          explicitBindings(state, resolved.workspaceId),
        )
      } catch {
        return {
          kind: "unavailable",
          message: "라벨 폴더를 찾지 못했어요. 설정에서 라벨 폴더를 확인해 주세요.",
        }
      }
    },
    openSourceFile: async (rawRequest: unknown): Promise<DesktopOpenFolderResult> => {
      const request = parseOpenSourceFileRequest(rawRequest)
      if (request === null) throw new TypeError("Invalid source file request")
      const current = await settings()
      const target =
        request.kind === "inventory"
          ? current.inventoryWorkbook
          : join(current.labelFolder, ...request.relativePath.split("/"))
      const missing =
        request.kind === "inventory"
          ? "설정에서 관리대장(XLSX)을 먼저 골라 주세요."
          : "라벨 파일을 찾지 못했어요. 라벨 폴더를 확인해 주세요."
      if (target.trim() === "") return { kind: "unavailable", message: missing }
      try {
        if (!(await stat(target)).isFile()) return { kind: "unavailable", message: missing }
      } catch {
        return { kind: "unavailable", message: missing }
      }
      const failure = await dependencies.openPath(target)
      return failure === ""
        ? { kind: "opened", path: target }
        : { kind: "unavailable", message: "파일을 열지 못했어요. 연결된 프로그램을 확인해 주세요." }
    },
    getProductLinkCandidates: async (rawRelativePath: unknown) => {
      const relativePath = parseRelativeLabelPath(rawRelativePath)
      if (relativePath === null) throw new TypeError("Invalid product link path")
      const { current, resolved } = await requireWorkspace()
      return readProductLinkCandidates(current, relativePath, resolved.workspaceId)
    },
    saveProductLink: (rawLink: unknown): Promise<DesktopSnapshot> =>
      withConfigurationMutation(async () => {
        const link = parseProductLinkRequest(rawLink)
        if (link === null) throw new TypeError("Invalid product link")
        const { current, resolved } = await requireWorkspace()
        const candidates = await readProductLinkCandidates(
          current,
          link.label.relativePath,
          resolved.workspaceId,
        )
        if (
          candidates.partName !== link.label.partName ||
          candidates.species !== link.label.species ||
          !candidates.candidates.some(
            (target) =>
              target.category === link.target.category &&
              target.productName === link.target.productName &&
              target.origin === link.target.origin,
          )
        ) {
          throw new TypeError("Product link is no longer compatible with this label and workbook")
        }
        const appState = store()
        await appState.upsertProductLink({ ...link, workspaceId: resolved.workspaceId })
        await appState.recordWorkspace({
          labelFolder: current.labelFolder,
          workspaceId: resolved.workspaceId,
        })
        return snapshot()
      }),
    snapshot,
  }
}

export type DesktopHandlers = ReturnType<typeof createDesktopHandlers>
