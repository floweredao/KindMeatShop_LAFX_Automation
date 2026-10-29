import { ScanLine } from "lucide-react"
import { type FormEvent, useEffect, useRef, useState } from "react"
import type { DesktopHistoryCorrection, DesktopValidationResult } from "../../electron/contracts.ts"
import { InlineAlert } from "./Feedback.tsx"

type HistoryCorrectionDialogProps = {
  readonly error: string | null
  readonly initialRelativePath: string
  readonly onCancel: () => void
  readonly onEdit: () => void
  readonly onSubmit: (correction: DesktopHistoryCorrection, exclusionOverride?: boolean) => void
  readonly excludedRelativePaths?: readonly string[]
  readonly pending: boolean
  readonly relativePaths: readonly string[]
}

export function HistoryCorrectionDialog({
  error,
  initialRelativePath,
  onCancel,
  onEdit,
  onSubmit,
  pending,
  relativePaths,
  excludedRelativePaths = [],
}: HistoryCorrectionDialogProps) {
  const [historyNumber, setHistoryNumber] = useState("")
  const [relativePath, setRelativePath] = useState(initialRelativePath)
  const [exclusionOverride, setExclusionOverride] = useState(false)
  const excluded = excludedRelativePaths.includes(relativePath)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const historyInputRef = useRef<HTMLInputElement>(null)
  const labelSelectRef = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null || dialog.open) return
    if (typeof dialog.showModal === "function") dialog.showModal()
    else dialog.setAttribute("open", "")
    if (initialRelativePath === "") labelSelectRef.current?.focus()
    else historyInputRef.current?.focus()
  }, [initialRelativePath])

  function submitCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const nextHistoryNumber = historyNumber.trim()
    if (relativePath === "") {
      setFieldError("정정할 라벨을 선택하세요.")
      labelSelectRef.current?.focus()
      return
    }
    if (nextHistoryNumber === "") {
      setFieldError("새 이력번호를 입력하거나 스캔하세요.")
      historyInputRef.current?.focus()
      return
    }
    if (excluded && !exclusionOverride) {
      setFieldError("저장된 예외를 유지하고 이번 한 번만 정정할지 확인하세요.")
      return
    }
    onSubmit({ historyNumber: nextHistoryNumber, relativePath }, excluded && exclusionOverride)
  }

  const edit = () => {
    setFieldError(null)
    onEdit()
  }

  return (
    <dialog
      aria-busy={pending}
      aria-describedby="history-correction-description"
      aria-labelledby="history-correction-title"
      className="history-workflow-dialog history-correction-dialog dialog-compact"
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) onCancel()
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !pending) {
          event.preventDefault()
          onCancel()
        }
      }}
      ref={dialogRef}
    >
      <header className="result-details-header">
        <div>
          <h2 id="history-correction-title">현장 이력번호 정정</h2>
          <p id="history-correction-description">
            입력한 번호와 DB·XLSX·현재 라벨의 도축일을 비교합니다. 더 최근인 번호만 반영하며 원본
            라벨은 변경하지 않습니다.
          </p>
        </div>
      </header>
      <form className="history-correction-form" onSubmit={submitCorrection}>
        <div className="history-workflow-body">
          {error === null && fieldError === null ? null : (
            <InlineAlert tone="error">{error ?? fieldError}</InlineAlert>
          )}
          <label className="history-field" htmlFor="history-correction-label">
            <span>정정할 라벨</span>
            <select
              aria-required="true"
              disabled={pending}
              id="history-correction-label"
              onChange={(event) => {
                setRelativePath(event.target.value)
                setExclusionOverride(false)
                edit()
              }}
              ref={labelSelectRef}
              value={relativePath}
            >
              <option value="">라벨을 선택하세요</option>
              {relativePaths.map((path) => (
                <option key={path} value={path}>
                  {path}
                </option>
              ))}
            </select>
          </label>
          {excluded ? (
            <label className="history-option">
              <input
                type="checkbox"
                checked={exclusionOverride}
                disabled={pending}
                onChange={(event) => {
                  setExclusionOverride(event.target.checked)
                  edit()
                }}
              />
              <span>저장된 예외를 유지하고 이번 한 번만 이 라벨 정정</span>
            </label>
          ) : null}
          <label className="history-field" htmlFor="history-correction-number">
            <span>새 이력번호</span>
            <span className="history-input-shell">
              <ScanLine aria-hidden="true" />
              <input
                aria-required="true"
                autoCapitalize="none"
                autoComplete="off"
                disabled={pending}
                enterKeyHint="done"
                id="history-correction-number"
                inputMode="numeric"
                onChange={(event) => {
                  setHistoryNumber(event.target.value)
                  edit()
                }}
                placeholder="바코드를 스캔하거나 번호를 입력하세요"
                ref={historyInputRef}
                spellCheck={false}
                type="text"
                value={historyNumber}
              />
            </span>
          </label>
        </div>
        <footer className="dialog-actions history-workflow-footer">
          <button className="secondary-button" disabled={pending} onClick={onCancel} type="button">
            취소
          </button>
          <button className="dialog-primary" disabled={pending} type="submit">
            {pending ? "정정 검증 중입니다" : "정정하고 검증 시작"}
          </button>
        </footer>
      </form>
    </dialog>
  )
}

type HistoryCorrectionHeaderProps = {
  readonly disabled: boolean
  readonly initialRelativePath: string
  readonly onSubmit: (
    correction: DesktopHistoryCorrection,
    exclusionOverride?: boolean,
  ) => Promise<DesktopValidationResult | null>
  readonly excludedRelativePaths?: readonly string[]
  /** Opens the dialog for one label from a result row, even after a run has completed. */
  readonly openRequest?: { readonly key: number; readonly relativePath: string } | null
  readonly relativePaths: readonly string[]
}

export function HistoryCorrectionHeader({
  disabled,
  initialRelativePath,
  onSubmit,
  openRequest = null,
  relativePaths,
  excludedRelativePaths,
}: HistoryCorrectionHeaderProps) {
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [requestedPath, setRequestedPath] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (openRequest === null) return
    setRequestedPath(openRequest.relativePath)
    setError(null)
    setOpen(true)
  }, [openRequest])

  function cancel() {
    setOpen(false)
    setRequestedPath(null)
    setError(null)
    queueMicrotask(() => triggerRef.current?.focus())
  }

  async function submit(correction: DesktopHistoryCorrection, exclusionOverride = false) {
    if (pending) return
    setPending(true)
    setError(null)
    const nextResult = await onSubmit(correction, exclusionOverride)
    if (nextResult === null || nextResult.kind === "blocked") {
      setError(nextResult?.message ?? "검증 결과를 확인하지 못했습니다. 다시 시도하세요.")
      setPending(false)
      return
    }
    setOpen(false)
    setRequestedPath(null)
    setPending(false)
  }

  return (
    <>
      <header className="validation-workbench-header">
        <h2 id="validation-workbench-title">수정 범위와 준비 상태</h2>
        <button
          className="secondary-button"
          disabled={disabled}
          onClick={() => setOpen(true)}
          ref={triggerRef}
          type="button"
        >
          현장 이력번호 정정
        </button>
      </header>
      {open ? (
        <HistoryCorrectionDialog
          error={error}
          initialRelativePath={requestedPath ?? initialRelativePath}
          onCancel={cancel}
          onEdit={() => setError(null)}
          onSubmit={(correction, override) => void submit(correction, override)}
          {...(excludedRelativePaths === undefined ? {} : { excludedRelativePaths })}
          pending={pending}
          relativePaths={relativePaths}
        />
      ) : null}
    </>
  )
}
