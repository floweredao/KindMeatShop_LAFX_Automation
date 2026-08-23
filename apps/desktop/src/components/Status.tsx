import { Check, CircleAlert, Clock3, CloudOff, LoaderCircle } from "lucide-react"
import type { ReactNode } from "react"

export type StatusTone = "blocked" | "forbidden" | "neutral" | "ready" | "warning"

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
          : CircleAlert

  return (
    <span className="status-badge" data-tone={tone}>
      <Icon aria-hidden="true" />
      {children}
    </span>
  )
}

type ConnectionBannerProps = {
  readonly mode:
    | "approval_pending"
    | "checking"
    | "connected"
    | "contract_unverified"
    | "malformed_response"
    | "network_failure"
    | "timeout"
    | "unconfigured"
}

const connectionCopy: Record<ConnectionBannerProps["mode"], string> = {
  approval_pending: "MeatWatch API 사용 승인을 기다리고\u00a0있습니다",
  checking: "MeatWatch API 연결을 확인하고\u00a0있습니다",
  connected: "MeatWatch API가 연결되었습니다",
  contract_unverified: "승인된 MeatWatch API 계약 확인이\u00a0필요합니다",
  malformed_response: "MeatWatch API 응답을 확인할 수\u00a0없습니다",
  network_failure: "MeatWatch API 네트워크 연결을 확인하세요",
  timeout: "MeatWatch API 응답 시간이 초과되었습니다",
  unconfigured: "승인된 MeatWatch API 설정이\u00a0필요합니다",
}

export function ConnectionBanner({ mode }: ConnectionBannerProps) {
  const blocked = mode !== "connected" && mode !== "checking"
  const Icon = mode === "checking" ? LoaderCircle : blocked ? CloudOff : Check

  return (
    <div className="connection-banner" data-mode={mode} role={blocked ? "alert" : "status"}>
      <Icon className={mode === "checking" ? "spin" : undefined} aria-hidden="true" />
      <span>
        <strong>{connectionCopy[mode]}</strong>
        {blocked ? <small>설정에서 연결 정보를 확인한 뒤 다시 시도하세요.</small> : null}
      </span>
    </div>
  )
}
