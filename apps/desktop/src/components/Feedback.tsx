import { Check, CircleAlert, Info, LoaderCircle, TriangleAlert, X } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"

type AlertTone = "error" | "info" | "success" | "warning"

export function InlineAlert({
  children,
  tone,
}: {
  readonly children: ReactNode
  readonly tone: AlertTone
}) {
  const Icon =
    tone === "success" ? Check : tone === "warning" ? TriangleAlert : tone === "error" ? X : Info

  return (
    <div className="inline-alert" data-tone={tone} role={tone === "error" ? "alert" : "status"}>
      <Icon aria-hidden="true" />
      <div className="inline-alert-content">{children}</div>
    </div>
  )
}

export type ProgressStep = {
  readonly label: string
  readonly state: "complete" | "current" | "failed" | "pending"
}

const progressStateCopy: Record<ProgressStep["state"], string> = {
  complete: "완료",
  current: "진행 중",
  failed: "실패",
  pending: "대기",
}

export function ProgressSteps({ steps }: { readonly steps: readonly ProgressStep[] }) {
  return (
    <ol className="progress-steps" aria-label="검증 진행 상태">
      {steps.map((step, index) => (
        <li
          key={step.label}
          data-state={step.state}
          aria-current={step.state === "current" ? "step" : undefined}
        >
          <span className="progress-index" aria-hidden="true">
            {step.state === "complete" ? (
              <Check />
            ) : step.state === "failed" ? (
              <X />
            ) : step.state === "current" ? (
              <LoaderCircle className="spin" />
            ) : (
              index + 1
            )}
          </span>
          {step.label}
          <small className="progress-state">{progressStateCopy[step.state]}</small>
        </li>
      ))}
    </ol>
  )
}

export function ConfirmDialogPreview() {
  const [mode, setMode] = useState<"confirm" | "destructive" | null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null) {
      return
    }
    if (mode !== null && !dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal()
      } else {
        dialog.setAttribute("open", "")
      }
    }
    if (mode === null && dialog.open) {
      if (typeof dialog.close === "function") {
        dialog.close()
      } else {
        dialog.removeAttribute("open")
      }
    }
  }, [mode])

  const destructive = mode === "destructive"

  return (
    <div className="dialog-showcase">
      <p>확인과 금지 경고를 열어 Esc 키와 닫기 동작을 확인합니다.</p>
      <div className="dialog-trigger-row">
        <button className="secondary-button" type="button" onClick={() => setMode("confirm")}>
          확인 대화상자 열기
        </button>
        <button
          className="secondary-button destructive-trigger"
          type="button"
          onClick={() => setMode("destructive")}
        >
          금지 경고 열기
        </button>
      </div>
      <dialog
        className="dialog-preview"
        data-tone={destructive ? "destructive" : "confirm"}
        ref={dialogRef}
        aria-labelledby="dialog-preview-title"
        onCancel={() => setMode(null)}
        onClose={() => setMode(null)}
      >
        <CircleAlert aria-hidden="true" />
        <h2 id="dialog-preview-title">
          {destructive ? "이 이력번호는 사용할 수 없습니다" : "검증을 시작할까요?"}
        </h2>
        <p>
          {destructive
            ? "소비기한을 넘긴 라벨은 생성하지 않습니다. 이력번호를 교체하세요."
            : "원본 라벨은 수정하지 않고, 검증된 Excel 데이터만 새로 만듭니다."}
        </p>
        <div className="dialog-actions">
          <button className="secondary-button" type="button" onClick={() => setMode(null)}>
            {destructive ? "닫기" : "취소"}
          </button>
          {destructive ? null : (
            <button className="dialog-primary" type="button" onClick={() => setMode(null)}>
              검증 시작
            </button>
          )}
        </div>
      </dialog>
    </div>
  )
}

export function ToastPreview({
  message,
  tone,
}: {
  readonly message: string
  readonly tone: "error" | "success"
}) {
  const [visible, setVisible] = useState(true)
  const Icon = tone === "success" ? Check : X

  if (!visible) {
    return (
      <span className="sr-only" role="status" aria-live="polite">
        알림을 닫았습니다
      </span>
    )
  }

  return (
    <div className="toast-preview" data-tone={tone} role="status" aria-live="polite">
      <Icon aria-hidden="true" />
      <span>{message}</span>
      <button type="button" aria-label="알림 닫기" onClick={() => setVisible(false)}>
        <X aria-hidden="true" />
      </button>
    </div>
  )
}
