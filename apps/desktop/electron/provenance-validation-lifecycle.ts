import { randomUUID } from "node:crypto"
import type { RoutedHistoryGateway } from "../../../src/history-provider-routing.ts"
import type { MappingRequired, ProductMappingBinding } from "../../../src/product-mapping.ts"
import type { DesktopSettings } from "./contracts.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import { prepareProvenanceValidation } from "./provenance-validation.ts"
import type {
  ProvenanceReadySession,
  ProvenanceReviewItem,
} from "./provenance-validation-contract.ts"
import type { ProvenanceBlockedReason } from "./provenance-validation-observations.ts"

export type DesktopProvenanceInput = {
  readonly appCorrections?: ReadonlyMap<string, string>
  readonly currentRoot: string | null
  readonly historyGateway: RoutedHistoryGateway
  readonly ledger: ProvenanceLedger
  readonly mappingBindings: readonly ProductMappingBinding[]
  readonly settings: DesktopSettings
  readonly stagingParentPath: string
}

export type DesktopProvenanceRun =
  | { readonly kind: "blocked"; readonly message: string; readonly reason: string }
  | { readonly items: readonly ProvenanceReviewItem[]; readonly kind: "history_review_required" }
  | { readonly kind: "mapping_required"; readonly mappings: readonly MappingRequired[] }
  | { readonly kind: "ready"; readonly runId: string; readonly session: ProvenanceReadySession }

export type ProvenanceRunResult<Result> =
  | {
      readonly evidencePath?: string | null
      readonly kind: "blocked"
      readonly message: string
      readonly reason: string
    }
  | { readonly items: readonly ProvenanceReviewItem[]; readonly kind: "history_review_required" }
  | { readonly kind: "mapping_required"; readonly mappings: readonly MappingRequired[] }
  | { readonly kind: "ran"; readonly result: Result }

export function provenanceBlockedMessage(reason: ProvenanceBlockedReason): string {
  switch (reason) {
    case "wrong_root":
      return "기록된 최신 라벨 폴더를 찾을 수 없거나 다른 폴더로 바뀌었습니다. 폴더를 확인하세요."
    case "membership_mismatch":
      return "최신 라벨 폴더에 원본에 없는 라벨이 있습니다. 폴더 구성을 확인하세요."
    case "partial_observation":
      return "최신 라벨 폴더의 일부만 확인할 수 있어 작업을 중단했습니다."
    case "source_race":
      return "검증 중 원본 파일이 변경되어 작업을 중단했습니다."
    case "unsafe_byte_scope":
      return "라벨에서 허용되지 않은 부분이 수정되었습니다. 원본을 확인하세요."
    case "inconsistent_byte_audit":
      return "라벨 변경 내용을 신뢰할 수 없어 작업을 중단했습니다."
    case "ambiguous_product_identity":
      return "XLSX 상품 후보가 여러 개입니다. 올바른 품목·상품·원산지를 선택하세요."
    case "missing_product_identity":
      return "라벨에 연결할 상품 정보를 찾을 수 없습니다."
    case "missing_history_number":
      return "라벨에서 이력번호를 찾을 수 없습니다."
    case "provider_unavailable":
      return "이번 작업에 필요한 이력 조회 API 연결을 확인할 수 없습니다."
    case "provider_invalid":
      return "이력번호를 공식 이력 조회에서 확인하지 못했습니다."
    case "inventory_unreadable":
      return "이력번호 XLSX를 읽을 수 없습니다. 파일과 열 이름을 확인하세요."
    case "label_folder_failed":
      return "원본 라벨 폴더를 읽을 수 없습니다. 경로와 접근 권한을 확인하세요."
    case "staging_failed":
      return "라벨 사본 작업 공간을 준비하지 못했습니다. 저장 공간을 확인하세요."
    default: {
      const unreachable: never = reason
      return unreachable
    }
  }
}

export async function openProvenanceRun(
  input: DesktopProvenanceInput,
): Promise<DesktopProvenanceRun> {
  const runId = randomUUID()
  const prepared = await prepareProvenanceValidation({
    ledger: input.ledger,
    roots: {
      currentRoot: input.currentRoot,
      originalRoot: input.settings.labelFolder,
      outputRoot: input.settings.outputDirectory,
      stagingParentPath: input.stagingParentPath,
    },
    runId,
    sources: {
      ...(input.appCorrections === undefined ? {} : { appCorrections: input.appCorrections }),
      historyGateway: input.historyGateway,
      inventoryWorkbook: input.settings.inventoryWorkbook,
      mappingBindings: input.mappingBindings,
    },
  })
  switch (prepared.kind) {
    case "blocked":
      return {
        kind: "blocked",
        message: provenanceBlockedMessage(prepared.reason),
        reason: prepared.reason,
      }
    case "history_review_required":
      await prepared.cleanup()
      return { items: prepared.items, kind: "history_review_required" }
    case "mapping_required":
      return prepared
    case "ready":
      return { kind: "ready", runId, session: prepared }
    default: {
      const unreachable: never = prepared
      return unreachable
    }
  }
}

/** Owns settlement and cleanup for one desktop provenance run. */
export async function withProvenanceRun<Result extends { readonly kind: string }>(
  input: DesktopProvenanceInput,
  run: (
    session: ProvenanceReadySession,
  ) => Promise<{ readonly publishedPath: string | null; readonly result: Result }>,
): Promise<ProvenanceRunResult<Result>> {
  const opened = await openProvenanceRun(input)
  if (opened.kind !== "ready") return opened
  try {
    const outcome = await run(opened.session)
    if (outcome.publishedPath === null) {
      if (outcome.result.kind !== "completed") {
        await opened.session.settle({ kind: "failed" })
        return { kind: "ran", result: outcome.result }
      }
      const settlement = await opened.session.settle({ kind: "no_output" })
      return settlement.kind === "committed"
        ? { kind: "ran", result: outcome.result }
        : {
            evidencePath: null,
            kind: "blocked",
            message: "출력 없는 검증 결과를 이력 원장에 확정하지 못했습니다.",
            reason: "no_output_recovery_required",
          }
    }
    const settlement = await opened.session.settle({
      currentPath: outcome.publishedPath,
      kind: "published",
    })
    return settlement.kind === "committed"
      ? { kind: "ran", result: outcome.result }
      : {
          evidencePath: outcome.publishedPath,
          kind: "blocked",
          message: "출력은 보존했지만 이력 원장 확정을 완료하지 못했습니다.",
          reason: "publication_recovery_required",
        }
  } catch (error) {
    await opened.session.settle({ kind: "interrupted" })
    throw error
  } finally {
    await opened.session.cleanup()
  }
}
