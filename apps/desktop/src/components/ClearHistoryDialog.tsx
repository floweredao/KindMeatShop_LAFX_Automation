import { useEffect, useRef } from "react"

type ClearHistoryDialogProps = {
  readonly count: number
  readonly onCancel: () => void
  readonly onConfirm: () => void
  readonly pending: boolean
}

export function ClearHistoryDialog({
  count,
  onCancel,
  onConfirm,
  pending,
}: ClearHistoryDialogProps) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null || dialog.open) return
    if (typeof dialog.showModal === "function") dialog.showModal()
    else dialog.setAttribute("open", "")
    cancelRef.current?.focus()
  }, [])

  return (
    <dialog
      aria-describedby="clear-history-description clear-history-warning"
      aria-labelledby="clear-history-title"
      aria-busy={pending}
      className="result-details-dialog dialog-compact"
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) onCancel()
      }}
      ref={dialogRef}
    >
      <header className="result-details-header">
        <div>
          <h2 id="clear-history-title">완료 내역을 모두 삭제할까요?</h2>
          <p id="clear-history-description">저장된 완료 내역 {count}건을 이 기기에서 삭제합니다.</p>
        </div>
      </header>
      <div className="result-details-content">
        <p id="clear-history-warning">
          삭제 후에는 되돌릴 수 없습니다. 원본 라벨, 생성된 라벨 파일, 출력 폴더와 설정은 삭제되지
          않습니다.
        </p>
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
          className="dialog-primary destructive-button"
          disabled={pending}
          onClick={onConfirm}
          type="button"
        >
          {pending ? "삭제 중입니다" : "완료 내역 모두 삭제"}
        </button>
      </footer>
    </dialog>
  )
}
