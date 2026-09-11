import type { HistoryProviderFailure } from "../../../src/history-provider-routing.ts"
import type { MeatWatchBlockedReason } from "../../../src/meatwatch-gateway.ts"

const failureMessages = {
  approval_pending:
    "API 인증 또는 이용 승인을 확인하지 못했습니다. 인증 정보와 이용 승인을 확인하세요.",
  contract_unverified:
    "API 설정 또는 조회 계약을 확인하지 못했습니다. 인증 정보의 형식과 지원 여부를 확인하세요.",
  malformed_response: "API 응답 형식 또는 필수 조회 정보가 올바르지 않아 검증할 수 없습니다.",
  network_failure: "API 요청 중 네트워크 또는 서버 오류가 발생했습니다. 연결 상태를 확인하세요.",
  timeout: "API 요청 시간이 초과되었습니다. 잠시 후 다시 시도하세요.",
  unconfigured: "API 인증 정보가 설정되지 않았습니다. 설정에서 인증 정보를 입력하세요.",
} as const satisfies Record<MeatWatchBlockedReason, string>

/** Only typed diagnostic fields are displayed; never include credentials or response bodies. */
export function historyProviderFailureMessage(failures: readonly HistoryProviderFailure[]): string {
  return failures
    .map((failure) => {
      const provider = failure.provider === "mtrace_domestic" ? "Mtrace(국내)" : "MeatWatch(수입)"
      const history =
        failure.historyNumber === undefined ? "" : ` 이력번호 ${failure.historyNumber}`
      return `${provider}${history}: ${failureMessages[failure.reason]}`
    })
    .join("\n")
}
