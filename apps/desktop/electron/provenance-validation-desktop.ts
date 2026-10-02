import { randomUUID } from "node:crypto"
import { mkdir, realpath } from "node:fs/promises"
import path from "node:path"
import {
  maximumLabelFiles,
  maximumLabelFolderBytes,
  maximumLabelFolderEntries,
} from "../../../src/label-inventory.ts"
import { workspacePublicationPaths } from "../../../src/patched-label-daily.ts"
import type { ValidationFileFailure } from "../../../src/validation-plan.ts"
import type { ValidationSessionError } from "../../../src/validation-session.ts"
import type {
  DesktopHistoryReviewDecision,
  DesktopHistoryReviewResult,
  DesktopValidationRequest,
  DesktopValidationResult,
} from "./contracts.ts"
import { historyProviderFailureMessage } from "./history-provider-error.ts"
import { parseHistoryReviewDecisions } from "./ipc-contract.ts"
import { acceptProvenanceReview } from "./provenance-validation.ts"
import type { DesktopProvenanceInput } from "./provenance-validation-lifecycle.ts"

export {
  type DesktopProvenanceInput,
  type DesktopProvenanceRun,
  openProvenanceRun,
  type ProvenanceRunResult,
  provenanceBlockedMessage,
  withProvenanceRun,
} from "./provenance-validation-lifecycle.ts"

/** Mutable because this gate coordinates validation and review IPC operations. */
export type DesktopOperationGate = { running: boolean }

export async function resolveDesktopHistoryReviews(
  gate: DesktopOperationGate,
  rawDecisions: unknown,
  loadInput: () => Promise<DesktopProvenanceInput | null>,
): Promise<DesktopHistoryReviewResult> {
  const decisions = parseHistoryReviewDecisions(rawDecisions)
  if (decisions === null) throw new TypeError("Invalid history review decisions")
  if (gate.running) {
    return {
      acceptedRelativePaths: [],
      failedRelativePath: decisions[0].token.relativePath,
      kind: "rejected",
      reason: "validation_in_progress",
    }
  }
  gate.running = true
  try {
    const input = await loadInput()
    return input === null
      ? {
          acceptedRelativePaths: [],
          failedRelativePath: decisions[0].token.relativePath,
          kind: "rejected",
          reason: "source_changed",
        }
      : await acceptDesktopHistoryReviews(input, decisions)
  } finally {
    gate.running = false
  }
}

export async function acceptDesktopHistoryReviews(
  input: DesktopProvenanceInput,
  decisions: readonly DesktopHistoryReviewDecision[],
): Promise<DesktopHistoryReviewResult> {
  const acceptedRelativePaths: string[] = []
  for (const decision of decisions) {
    let originalRoot: string
    try {
      originalRoot = await realpath(input.settings.labelFolder)
    } catch {
      return {
        acceptedRelativePaths,
        failedRelativePath: decision.token.relativePath,
        kind: "rejected",
        reason: "source_changed",
      }
    }
    const workspace = input.ledger.getWorkspaceForOriginalRoot(originalRoot)
    if (workspace === null || workspace.id !== decision.token.workspaceId) {
      return {
        acceptedRelativePaths,
        failedRelativePath: decision.token.relativePath,
        kind: "rejected",
        reason: "source_changed",
      }
    }
    const paths =
      workspace.originalRoot !== originalRoot
        ? { outputDirectory: path.join(workspace.outputRoot, "output") }
        : workspacePublicationPaths({
            workspaceId: workspace.id,
            outputDirectory: input.settings.outputDirectory,
            archiveDirectory: input.settings.archiveDirectory,
          })
    await mkdir(paths.outputDirectory, { recursive: true })
    const stagingParentPath =
      workspace.originalRoot !== originalRoot
        ? path.join(workspace.outputRoot, "staging")
        : input.stagingParentPath
    if (workspace.originalRoot !== originalRoot) await mkdir(stagingParentPath, { recursive: true })
    const acceptance = await acceptProvenanceReview(
      {
        ledger: input.ledger,
        roots: {
          currentRoot: workspace.currentRoot,
          originalRoot: workspace.originalRoot,
          outputRoot: paths.outputDirectory,
          stagingParentPath,
        },
        runId: randomUUID(),
        sources: {
          historyGateway: input.historyGateway,
          inventoryWorkbook: input.settings.inventoryWorkbook,
          mappingBindings: input.mappingBindings,
        },
      },
      decision.token,
      decision.choice,
    )
    if (acceptance.kind === "rejected") {
      return {
        acceptedRelativePaths,
        failedRelativePath: decision.token.relativePath,
        kind: "rejected",
        reason: acceptance.reason,
      }
    }
    acceptedRelativePaths.push(decision.token.relativePath)
  }
  return { acceptedRelativePaths, kind: "accepted" }
}

function portableRelativePath(labelFolder: string, labelPath: string): string | null {
  const usesWindowsPath = (value: string) =>
    path.win32.isAbsolute(value) && !path.posix.isAbsolute(value)
  const pathApi =
    usesWindowsPath(labelFolder) || usesWindowsPath(labelPath) ? path.win32 : path.posix
  const relative = pathApi.relative(pathApi.resolve(labelFolder), pathApi.resolve(labelPath))
  return relative.startsWith("..") || pathApi.isAbsolute(relative)
    ? null
    : relative.split(pathApi.sep).join("/")
}

/**
 * Provenance already decided these labels must stay untouched. A bulk run excludes them from the
 * staged session; an individual run of a skipped label needs no staged session at all.
 */
export function skippedLabelPlan(
  request: DesktopValidationRequest,
  labelFolder: string,
  skipped: readonly ValidationFileFailure[],
):
  | { readonly kind: "run"; readonly request: DesktopValidationRequest }
  | { readonly kind: "skip"; readonly result: DesktopValidationResult } {
  if (request.mode === "individual") {
    const selected = portableRelativePath(labelFolder, request.labelPath)
    const failures = skipped.filter((failure) => failure.relativePath === selected)
    return failures.length === 0
      ? { kind: "run", request }
      : {
          kind: "skip",
          result: {
            archivedCount: 0,
            archivedOutputs: [],
            archivedPath: null,
            editedCount: 0,
            failedFiles: failures,
            historySources: [],
            kind: "completed",
            modifiedFiles: [],
            outputPath: null,
            replacementList: [],
          },
        }
  }
  const listed = new Set(request.listedLabelPaths)
  const excluded = new Set(request.excludedLabelPaths)
  const additional = skipped
    .map((failure) => failure.relativePath)
    .filter((relativePath) => listed.has(relativePath) && !excluded.has(relativePath))
  return {
    kind: "run",
    request: {
      ...request,
      excludedLabelPaths: [...request.excludedLabelPaths, ...new Set(additional)],
    },
  }
}

export function withSkippedLabels(
  result: DesktopValidationResult,
  skipped: readonly ValidationFileFailure[],
): DesktopValidationResult {
  if (result.kind !== "completed" || skipped.length === 0) return result
  const skippedPaths = new Set(skipped.map((failure) => failure.relativePath))
  return {
    ...result,
    failedFiles: [...skipped, ...result.failedFiles],
    historySources: result.historySources.filter((item) => !skippedPaths.has(item.relativePath)),
  }
}

/** Re-roots an individual selection onto the staged copy the session reads from. */
export function stagedValidationRequest(
  request: DesktopValidationRequest,
  labelFolder: string,
  stagingRootPath: string,
): DesktopValidationRequest {
  if (request.mode === "bulk") {
    return {
      excludedLabelPaths: request.excludedLabelPaths,
      listedLabelFolder: request.listedLabelFolder,
      listedLabelPaths: request.listedLabelPaths,
      mode: request.mode,
    }
  }
  const usesWindowsPath = (value: string) =>
    path.win32.isAbsolute(value) && !path.posix.isAbsolute(value)
  const pathApi =
    usesWindowsPath(labelFolder) || usesWindowsPath(request.labelPath) ? path.win32 : path.posix
  const relative = pathApi.relative(
    pathApi.resolve(labelFolder),
    pathApi.resolve(request.labelPath),
  )
  return relative.startsWith("..") || pathApi.isAbsolute(relative)
    ? { labelPath: request.labelPath, mode: request.mode }
    : { labelPath: pathApi.join(stagingRootPath, relative), mode: request.mode }
}

export function errorMessage(error: ValidationSessionError): string {
  switch (error.kind) {
    case "history_choice_required":
      return "도축일이 같거나 기간이 겹치는 이력번호 중 이번에 사용할 번호를 선택하세요."
    case "inventory_workbook_failed":
      return "이력번호 XLSX를 읽을 수 없습니다. 파일과 열 이름을 확인하세요."
    case "label_folder_failed":
      switch (error.cause.kind) {
        case "invalid_path":
          return "라벨 폴더 경로가 비어 있습니다. 설정에서 폴더를 다시 선택하세요."
        case "not_directory":
          return "선택한 라벨 경로가 폴더가 아닙니다. 라벨 폴더를 다시 선택하세요."
        case "unreadable_folder":
          return "선택한 라벨 폴더를 읽을 수 없습니다. 경로와 접근 권한을 확인하세요."
        case "no_label_files":
          return "선택한 폴더와 하위 폴더에 .lafx 파일이 없습니다."
        case "unsafe_symbolic_link":
          return `라벨 폴더의 연결 파일을 안전하게 읽을 수 없습니다: ${error.cause.relativePath}`
        case "unsupported_entry":
          return `라벨 폴더에 지원하지 않는 항목이 있습니다: ${error.cause.relativePath}`
        case "label_file_too_large":
          return `라벨 파일이 허용 크기(64MB)를 초과합니다: ${error.cause.relativePath}`
        case "label_file_changed":
          return `라벨 파일이 읽는 중 변경되었습니다: ${error.cause.relativePath}`
        case "folder_too_deep":
          return `라벨 폴더 단계가 너무 깊습니다: ${error.cause.relativePath}`
        case "too_many_entries":
          return `라벨 폴더의 파일과 하위 폴더가 ${maximumLabelFolderEntries}개를 초과합니다. 작업 폴더를 나누세요.`
        case "too_many_label_files":
          return `라벨 파일이 ${maximumLabelFiles}개를 초과합니다. 작업 폴더를 나누세요.`
        case "label_folder_too_large":
          return `라벨 파일 전체 용량이 ${maximumLabelFolderBytes / 1024 / 1024}MB를 초과합니다. 작업 폴더를 나누세요.`
        case "invalid_label_filename":
          return `라벨 파일 이름을 해석할 수 없습니다: ${error.cause.fileName}`
        default: {
          const unreachable: never = error.cause
          return unreachable
        }
      }
    case "label_matching_failed":
      return error.cause.kind === "label_species_conflict"
        ? `라벨의 소·돼지 축종 정보가 서로 다릅니다. 제품 표시와 이력번호를 확인하세요: ${error.cause.relativePath}`
        : `라벨과 XLSX 상품명이 여러 행에 겹칩니다: ${error.cause.relativePath}`
    case "excluded_label_not_in_folder":
      return "예외 파일 목록이 현재 원본 라벨 폴더와 다릅니다. 목록을 다시 확인하세요."
    case "label_inventory_changed":
      return "원본 라벨 폴더의 파일 목록이 바뀌었습니다. 새 목록을 확인한 뒤 다시 실행하세요."
    case "individual_label_not_in_folder":
      return "개별 라벨은 설정된 라벨 폴더 안의 .lafx 파일만 선택할 수 있습니다."
    case "trace_sources_blocked":
      return historyProviderFailureMessage(error.failures)
    case "mapping_required":
      return "XLSX 상품 후보가 여러 개입니다. 올바른 품목·상품·원산지를 선택하세요."
    case "meatwatch_lookup_failed":
      if (error.cause.kind === "unsupported_domestic_record") {
        return "이 번호는 국내 소·돼지 Mtrace API 조회 대상이 아닙니다. 이력번호를 확인하세요."
      }
      return `MeatWatch에서 이력번호 ${error.historyNumber} 정보를 확인하지 못했습니다.`
    case "source_changed":
      return "검증 중 원본 파일이 변경되어 작업을 중단했습니다."
    case "output_failed":
      switch (error.cause.kind) {
        case "duplicate_label_path":
        case "duplicate_patch_path":
        case "patch_mismatch":
        case "unknown_patch_path":
        case "unsafe_label_path":
          return `라벨 "${error.cause.relativePath}"을 안전하게 처리할 수 없습니다. 출력은 만들지 않았습니다.`
        case "source_changed":
          return "검증 중 원본 파일이 변경되어 작업을 중단했습니다."
        case "recovery_failed":
        case "rollback_failed":
          return `이전 출력 복구에 실패했습니다. 출력 폴더 안의 ${path.win32.basename(error.cause.recoveryPath)} 폴더를 보존했습니다.`
        case "invalid_output_path":
          return "출력 폴더가 라벨 원본 안에 있거나 안전하지 않습니다. 다른 폴더를 선택하세요."
        case "publication_journal_failed":
          return "이력 원장에 출력 단계를 기록하지 못했습니다. 생성한 출력은 되돌렸습니다."
        case "invalid_session_id":
        case "no_labels":
        case "output_failed":
          return "검증된 라벨 복제 폴더를 안전하게 저장하지 못했습니다."
        case "cross_volume_archive":
          return "아카이브 폴더가 출력 폴더와 다른 드라이브에 있습니다. 같은 드라이브를 선택하세요."
        case "prepared_size_exceeded":
          return "수정할 라벨의 전체 용량이 안전 한도를 초과합니다. 작업 범위를 나눠 실행하세요."
        default: {
          const unreachable: never = error.cause
          return unreachable
        }
      }
    default: {
      const unreachable: never = error
      return unreachable
    }
  }
}
