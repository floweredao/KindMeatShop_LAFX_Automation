import { CheckCircle2, Circle, CircleAlert, FileSpreadsheet, FolderOpen, Radio } from "lucide-react"
import type { ReactNode } from "react"
import { formatDisplayPath } from "../display-path.ts"

type ReadinessStepProps = {
  readonly detail: string
  readonly kind: "api" | "folder" | "workbook"
  readonly label: string
  readonly state: "invalid" | "optional" | "ready" | "required" | "selected"
}

function ReadinessIcon({ kind }: { readonly kind: ReadinessStepProps["kind"] }) {
  if (kind === "folder") {
    return <FolderOpen aria-hidden="true" />
  }
  if (kind === "workbook") {
    return <FileSpreadsheet aria-hidden="true" />
  }
  return <Radio aria-hidden="true" />
}

export function ReadinessStep({ detail, kind, label, state }: ReadinessStepProps) {
  const StateIcon =
    state === "ready"
      ? CheckCircle2
      : state === "selected" || state === "optional"
        ? Circle
        : CircleAlert
  const stateLabel =
    state === "ready"
      ? kind === "api"
        ? "연결됨"
        : "검사 완료"
      : state === "selected"
        ? "선택됨"
        : state === "optional"
          ? "필요 시 조회"
          : state === "required"
            ? "설정 필요"
            : "확인 필요"

  return (
    <div className="readiness-step" data-state={state}>
      <span className="readiness-kind">
        <ReadinessIcon kind={kind} />
      </span>
      <span className="readiness-copy">
        <strong>{label}</strong>
        <small>{formatDisplayPath(detail)}</small>
      </span>
      <span className="readiness-state">
        <StateIcon aria-hidden="true" />
        {stateLabel}
      </span>
    </div>
  )
}

export function ReadinessGroup({ children }: { readonly children: ReactNode }) {
  return (
    <section className="readiness-group" aria-labelledby="readiness-heading">
      <h2 id="readiness-heading">데이터 소스 준비 상태</h2>
      <div className="readiness-steps">{children}</div>
    </section>
  )
}
