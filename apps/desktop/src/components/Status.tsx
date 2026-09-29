import { Check, CircleAlert, Clock3, CloudOff, Info, LoaderCircle } from "lucide-react"
import type { ReactNode } from "react"

export type StatusTone = "blocked" | "forbidden" | "info" | "neutral" | "ready" | "warning"

type StatusBadgeProps = {
  readonly children: ReactNode
  readonly tone: StatusTone
}

export function StatusBadge({ children, tone }: StatusBadgeProps) {
  const Icon =
    tone === "ready"
      ? Check
      : tone === "warning"
        ? Clock3
        : tone === "neutral"
          ? LoaderCircle
          : tone === "info"
            ? Info
            : CircleAlert

  return (
    <span className="status-badge" data-tone={tone}>
      <Icon aria-hidden="true" />
      {children}
    </span>
  )
}

export type ConnectionBannerMode =
  | "approval_pending"
  | "checking"
  | "connected"
  | "contract_unverified"
  | "malformed_response"
  | "network_failure"
  | "timeout"
  | "unchecked"
  | "unconfigured"

type ConnectionSource = "meatwatch_import" | "mtrace_domestic"
type ConnectionCopy = { readonly detail: string; readonly title: string }

type ConnectionBannerProps = {
  readonly mode: ConnectionBannerMode
  readonly source: ConnectionSource
}

const connectionCopy: Record<ConnectionSource, Record<ConnectionBannerMode, ConnectionCopy>> = {
  meatwatch_import: {
    approval_pending: {
      detail: "승인이 완료된 뒤 이력 조회 연결 확인을 다시 누르세요.",
      title: "MeatWatch API 사용 승인을 기다리고 있습니다",
    },
    checking: {
      detail: "수입 이력 조회 상태를 확인하고 있습니다.",
      title: "MeatWatch API 연결 확인 중",
    },
    connected: {
      detail: "수입 이력번호와 도축일을 확인할 수\u00a0있습니다.",
      title: "이력 조회 준비됨",
    },
    contract_unverified: {
      detail: "등록한 시스템 ID를 확인한 뒤 이력 조회 연결 확인을 다시 누르세요.",
      title: "승인된 MeatWatch API 계약 확인이 필요합니다",
    },
    malformed_response: {
      detail: "잠시 후 이력 조회 연결 확인을 다시 누르세요.",
      title: "MeatWatch API 응답을 확인할 수 없습니다",
    },
    network_failure: {
      detail: "네트워크를 확인한 뒤 이력 조회 연결 확인을 다시 누르세요.",
      title: "MeatWatch API에 연결하지 못했습니다",
    },
    timeout: {
      detail: "잠시 후 이력 조회 연결 확인을 다시 누르세요.",
      title: "MeatWatch API 응답 시간이 초과되었습니다",
    },
    unchecked: {
      detail: "시스템 ID를 입력하고 이력 조회 연결 확인을 누르세요.",
      title: "MeatWatch 연결 확인 전",
    },
    unconfigured: {
      detail: "MeatWatch 시스템 ID를 입력한 뒤 설정을 저장하세요.",
      title: "승인된 MeatWatch API 설정이 필요합니다",
    },
  },
  mtrace_domestic: {
    approval_pending: {
      detail:
        "공공데이터포털 활용 상태와 일반 인증키를 확인하고 이력 조회 연결 확인을 다시 누르세요. Mtrace\u00a0사이트의\u00a0API-KEY는 사용할 수\u00a0없습니다.",
      title: "공공데이터포털 활용 상태 확인이 필요합니다",
    },
    checking: {
      detail: "국내 이력 조회 상태를 확인하고 있습니다.",
      title: "Mtrace API 연결 확인 중",
    },
    connected: {
      detail: "국내 소·돼지·묶음번호와 도축일을 확인할 수\u00a0있습니다.",
      title: "Mtrace API 연결됨",
    },
    contract_unverified: {
      detail: "입력한 공공데이터포털 일반 인증키를 확인하고 이력 조회 연결 확인을 다시 누르세요.",
      title: "Mtrace API 계약 확인이 필요합니다",
    },
    malformed_response: {
      detail: "잠시 후 이력 조회 연결 확인을 다시 누르세요.",
      title: "Mtrace API 응답을 확인할 수 없습니다",
    },
    network_failure: {
      detail: "네트워크를 확인한 뒤 이력 조회 연결 확인을 다시 누르세요.",
      title: "Mtrace API에 연결하지 못했습니다",
    },
    timeout: {
      detail: "잠시 후 이력 조회 연결 확인을 다시 누르세요.",
      title: "Mtrace API 응답 시간이 초과되었습니다",
    },
    unchecked: {
      detail: "공공데이터포털에서 받은 일반 인증키를 입력하고 이력 조회 연결 확인을 누르세요.",
      title: "Mtrace API 연결 확인 전",
    },
    unconfigured: {
      detail: "공공데이터포털에서 받은 일반 인증키를 입력한 뒤 설정을 저장하세요.",
      title: "공공데이터포털 인증키가 필요합니다",
    },
  },
}

export function ConnectionBanner({ mode, source }: ConnectionBannerProps) {
  const blocked = mode !== "connected" && mode !== "checking" && mode !== "unchecked"
  const Icon =
    mode === "checking" ? LoaderCircle : mode === "unchecked" ? Clock3 : blocked ? CloudOff : Check
  const copy = connectionCopy[source][mode]

  return (
    <div
      className="connection-banner"
      data-mode={mode}
      data-source={source}
      role={blocked ? "alert" : "status"}
    >
      <Icon className={mode === "checking" ? "spin" : undefined} aria-hidden="true" />
      <span>
        <strong>{copy.title}</strong>
        <small>{copy.detail}</small>
      </span>
    </div>
  )
}
