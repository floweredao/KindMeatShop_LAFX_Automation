import { resolve, win32 } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import {
  createRoutedHistoryGateway,
  type RoutedHistoryGateway,
} from "../../../src/history-provider-routing.ts"
import {
  maximumLabelFiles,
  maximumLabelFolderBytes,
  maximumLabelFolderEntries,
} from "../../../src/label-inventory.ts"
import type { MeatWatchGateway } from "../../../src/meatwatch-gateway.ts"
import { createMeatWatchRestGateway, type MeatWatchFetch } from "../../../src/meatwatch-gateway.ts"
import { createMtraceOpenApiGateway } from "../../../src/mtrace-gateway.ts"
import type { ProductMappingBinding } from "../../../src/product-mapping.ts"
import {
  runValidationSession,
  type ValidationSessionError,
} from "../../../src/validation-session.ts"
import type {
  DesktopNotice,
  DesktopSettings,
  DesktopValidationRequest,
  DesktopValidationResult,
} from "./contracts.ts"

export type DesktopValidationDependencies = {
  readonly mappingBindings?: readonly ProductMappingBinding[]
  readonly manufacturingDate: Temporal.PlainDate
  readonly sessionId: string
} & (
  | { readonly historyGateway: RoutedHistoryGateway; readonly meatWatch?: never }
  | { readonly historyGateway?: never; readonly meatWatch: MeatWatchGateway }
)

export function createDesktopHistoryGateway(
  settings: DesktopSettings,
  fetcher: MeatWatchFetch = fetch,
): RoutedHistoryGateway {
  return createRoutedHistoryGateway({
    meatWatchImport: createMeatWatchRestGateway({
      fetcher,
      systemId: settings.meatWatchSystemId,
    }),
    mtraceDomestic: createMtraceOpenApiGateway({
      fetcher,
      serviceKey: settings.mtraceServiceKey ?? "",
    }),
  })
}

export const createDesktopMeatWatchGateway = createDesktopHistoryGateway

export function createDesktopValidationDependencies(
  settings: DesktopSettings,
): DesktopValidationDependencies {
  return {
    historyGateway: createDesktopHistoryGateway(settings),
    manufacturingDate: Temporal.Now.plainDateISO(),
    sessionId: Temporal.Now.instant().epochMilliseconds.toString(),
  }
}

function serializeNotice(notice: {
  readonly daysRemaining: number
  readonly historyNumber: string
  readonly maximumExpiry: Temporal.PlainDate
  readonly message: string
  readonly partName: string
  readonly practicalExpiry: Temporal.PlainDate
  readonly severity: "expired" | "warning"
}): DesktopNotice {
  return {
    daysRemaining: notice.daysRemaining,
    historyNumber: notice.historyNumber,
    maximumExpiry: notice.maximumExpiry.toString(),
    message: notice.message,
    partName: notice.partName,
    practicalExpiry: notice.practicalExpiry.toString(),
    severity: notice.severity,
  }
}

export function errorMessage(error: ValidationSessionError): string {
  switch (error.kind) {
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
      return `라벨과 XLSX 상품명이 여러 행에 겹칩니다: ${error.cause.relativePath}`
    case "excluded_label_not_in_folder":
      return "예외 파일 목록이 현재 원본 라벨 폴더와 다릅니다. 목록을 다시 확인하세요."
    case "label_inventory_changed":
      return "원본 라벨 폴더의 파일 목록이 바뀌었습니다. 새 목록을 확인한 뒤 다시 실행하세요."
    case "individual_label_not_in_folder":
      return "개별 라벨은 설정된 라벨 폴더 안의 .lafx 파일만 선택할 수 있습니다."
    case "trace_sources_blocked":
      return "이번 작업에 필요한 이력 조회 API 연결을 확인할 수 없습니다."
    case "mapping_required":
      return "XLSX 상품 후보가 여러 개입니다. 올바른 품목·상품·원산지를 선택하세요."
    case "meatwatch_lookup_failed":
      if (error.cause.kind === "unsupported_domestic_record") {
        return "국내산 이력번호는 축산물이력제(MTrace) 공식 API 연동 전에는 자동 확인할 수 없습니다."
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
          return `이전 출력 복구에 실패했습니다. 출력 폴더 안의 ${win32.basename(error.cause.recoveryPath)} 폴더를 보존했습니다.`
        case "invalid_output_path":
          return "출력 폴더가 라벨 원본 안에 있거나 안전하지 않습니다. 다른 폴더를 선택하세요."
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

export async function runDesktopValidation(
  settings: DesktopSettings,
  request: DesktopValidationRequest,
  dependencies: DesktopValidationDependencies = createDesktopValidationDependencies(settings),
): Promise<DesktopValidationResult> {
  if (
    request.mode === "bulk" &&
    resolve(settings.labelFolder) !== resolve(request.listedLabelFolder)
  ) {
    return {
      kind: "blocked",
      message: "원본 라벨 폴더가 바뀌었습니다. 파일 목록을 다시 확인하세요.",
      reason: "label_folder_changed",
    }
  }
  const archiveDirectory = settings.archiveDirectory.trim()
  const result = await runValidationSession(
    {
      ...(archiveDirectory === "" ? {} : { archiveDirectory }),
      inventoryWorkbook: settings.inventoryWorkbook,
      labelFolder: settings.labelFolder,
      manufacturingDate: dependencies.manufacturingDate,
      outputDirectory: settings.outputDirectory,
      selection:
        request.mode === "bulk"
          ? {
              excludedRelativePaths: request.excludedLabelPaths,
              kind: "bulk",
              listedRelativePaths: request.listedLabelPaths,
            }
          : { kind: "individual", labelPath: request.labelPath },
      sessionId: dependencies.sessionId,
    },
    dependencies.historyGateway === undefined
      ? {
          ...(dependencies.mappingBindings === undefined
            ? {}
            : { mappingBindings: dependencies.mappingBindings }),
          meatWatch: dependencies.meatWatch,
        }
      : {
          historyGateway: dependencies.historyGateway,
          ...(dependencies.mappingBindings === undefined
            ? {}
            : { mappingBindings: dependencies.mappingBindings }),
        },
  )

  if (!result.ok) {
    if (result.error.kind === "mapping_required") {
      return { kind: "mapping_required", mappings: result.error.mappings }
    }
    return { kind: "blocked", message: errorMessage(result.error), reason: result.error.kind }
  }

  return {
    archivedCount: result.output?.archivedCount ?? 0,
    archivedOutputs: result.output?.archivedOutputs ?? [],
    archivedPath: result.output?.archivedPath ?? null,
    editedCount: result.output?.editedCount ?? 0,
    failedFiles: result.failedFiles,
    historySources: result.historySources,
    kind: "completed",
    modifiedFiles: result.modifiedFiles,
    outputPath: result.output?.currentPath ?? null,
    replacementList: result.replacementList.map(serializeNotice),
  }
}
