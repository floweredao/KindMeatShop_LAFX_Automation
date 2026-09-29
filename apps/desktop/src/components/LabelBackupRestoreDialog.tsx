import { useEffect, useId, useRef } from "react"
import type { DesktopLabelBackup } from "../../electron/contracts.ts"
import { InlineAlert } from "./Feedback.tsx"

export type BackupFeedback = {
  readonly message: string
  readonly tone: "error" | "success"
}

export function LabelBackupRestoreDialog({
  backup,
  disabled,
  feedback,
  pending,
  relativePath,
  onCancel,
  onRestore,
  onScopeChange,
}: {
  readonly backup: DesktopLabelBackup
  readonly disabled: boolean
  readonly feedback: BackupFeedback | null
  readonly pending: boolean
  readonly relativePath: string
  readonly onCancel: () => void
  readonly onRestore: () => void
  readonly onScopeChange: (path: string) => void
}) {
  const titleId = useId()
  const descriptionId = useId()
  const scopeId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null || dialog.open) return
    dialog.showModal()
    cancelRef.current?.focus()
  }, [])
  return (
    <dialog
      aria-describedby={descriptionId}
      aria-labelledby={titleId}
      className="result-details-dialog"
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) onCancel()
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault()
          if (!pending) onCancel()
        }
      }}
      ref={dialogRef}
    >
      <header className="result-details-header">
        <div>
          <h2 id={titleId}>라벨 백업 복원</h2>
          <p id={descriptionId}>
            선택한 범위의 파일과 관련 기록을 백업 시점으로 되돌립니다. 현재 상태도 먼저 백업하며,
            복원한 라벨은 다시 검증한 뒤 인쇄하세요.
          </p>
        </div>
      </header>
      <div className="result-details-content">
        <label className="history-field" htmlFor={scopeId}>
          <span>복원 범위</span>
          <select
            disabled={pending}
            id={scopeId}
            onChange={(event) => onScopeChange(event.target.value)}
            value={relativePath}
          >
            <option value="">전체 라벨 ({backup.relativePaths.length}개)</option>
            {backup.relativePaths.map((path) => (
              <option key={path} value={path}>
                {path}
              </option>
            ))}
          </select>
        </label>
        {feedback === null ? null : (
          <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert>
        )}
      </div>
      <footer className="dialog-actions">
        <button
          className="secondary-button"
          disabled={pending}
          onClick={onCancel}
          ref={cancelRef}
          type="button"
        >
          취소
        </button>
        <button
          aria-busy={pending}
          className="product-primary-button dialog-primary"
          disabled={pending || disabled}
          onClick={onRestore}
          type="button"
        >
          {pending ? "복원 중입니다" : "복원"}
        </button>
      </footer>
    </dialog>
  )
}
