import { BadgeCheck } from "lucide-react"
import { type FormEvent, useEffect, useRef, useState } from "react"
import type {
  DesktopHistoryReviewDecision,
  DesktopHistoryReviewItem,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../../electron/contracts.ts"
import type { ReviewChoice } from "../../electron/provenance-validation-contract.ts"
import { InlineAlert } from "./Feedback.tsx"

type AcceptHistoryReviews = NonNullable<KindMeatDesktopApi["acceptHistoryReviews"]>

type HistoryReviewDialogProps = {
  readonly error: string | null
  readonly items: readonly DesktopHistoryReviewItem[]
  readonly onCancel: () => void
  readonly onSubmit: (decisions: readonly DesktopHistoryReviewDecision[]) => void
  readonly pending: boolean
  readonly submissionAvailable: boolean
}

function defaultChoices(items: readonly DesktopHistoryReviewItem[]): Record<string, ReviewChoice> {
  const choices: Record<string, ReviewChoice> = {}
  for (const item of items) {
    if (item.candidateHistories.xlsx !== null) choices[item.relativePath] = "xlsx"
    else if (item.candidateHistories.current !== null) choices[item.relativePath] = "current"
  }
  return choices
}

export function HistoryReviewDialog({
  error,
  items,
  onCancel,
  onSubmit,
  pending,
  submissionAvailable,
}: HistoryReviewDialogProps) {
  const [choices, setChoices] = useState(() => defaultChoices(items))
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    setChoices(defaultChoices(items))
  }, [items])

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null || dialog.open) return
    if (typeof dialog.showModal === "function") dialog.showModal()
    else dialog.setAttribute("open", "")
    titleRef.current?.focus()
  }, [])

  function submitReviews(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const decisions = items.flatMap((item) => {
      const choice = choices[item.relativePath]
      return choice === undefined ? [] : [{ choice, token: item.token }]
    })
    if (decisions.length === items.length) onSubmit(decisions)
  }

  return (
    <dialog
      aria-busy={pending}
      aria-describedby="history-review-description"
      aria-labelledby="history-review-title"
      className="history-workflow-dialog history-review-dialog"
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
      <form className="history-review-form" onSubmit={submitReviews}>
        <header className="result-details-header">
          <div>
            <h2 id="history-review-title" ref={titleRef} tabIndex={-1}>
              이력번호 선택 필요 · {items.length}개
            </h2>
            <p id="history-review-description">
              각 파일에 사용할 번호를 선택한 뒤 한 번에 검증을 계속하세요.
            </p>
          </div>
        </header>
        <div className="history-review-body">
          {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}
          <ol className="history-review-list">
            {items.map((item, index) => {
              const current = item.candidateHistories.current
              const xlsx = item.candidateHistories.xlsx
              return (
                <li key={item.relativePath}>
                  <article>
                    <h3>{item.relativePath}</h3>
                    <dl aria-label={`${item.relativePath} 이력번호 후보`}>
                      <div>
                        <dt>현재 라벨</dt>
                        <dd>{current === null ? "번호 없음" : <code>{current}</code>}</dd>
                      </div>
                      <div>
                        <dt>XLSX</dt>
                        <dd>{xlsx === null ? "번호 없음" : <code>{xlsx}</code>}</dd>
                      </div>
                    </dl>
                    <fieldset disabled={pending}>
                      <legend>
                        <span className="sr-only">{item.relativePath} · </span>사용할 이력번호
                      </legend>
                      <label className="history-option">
                        <input
                          checked={choices[item.relativePath] === "current"}
                          disabled={current === null}
                          name={`history-review-${index}`}
                          onChange={() =>
                            setChoices((currentChoices) => ({
                              ...currentChoices,
                              [item.relativePath]: "current",
                            }))
                          }
                          type="radio"
                          value="current"
                        />
                        <span>
                          {current === null
                            ? "번호 없음 · 선택할 수 없음"
                            : `현재 라벨 · ${current}`}
                        </span>
                      </label>
                      <label className="history-option">
                        <input
                          checked={choices[item.relativePath] === "xlsx"}
                          disabled={xlsx === null}
                          name={`history-review-${index}`}
                          onChange={() =>
                            setChoices((currentChoices) => ({
                              ...currentChoices,
                              [item.relativePath]: "xlsx",
                            }))
                          }
                          type="radio"
                          value="xlsx"
                        />
                        <span>
                          {xlsx === null ? "번호 없음 · 선택할 수 없음" : `XLSX 기준 · ${xlsx}`}
                        </span>
                        {xlsx === null ? null : (
                          <span className="status-badge history-recommendation" data-tone="ready">
                            <BadgeCheck aria-hidden="true" />
                            추천
                          </span>
                        )}
                      </label>
                    </fieldset>
                  </article>
                </li>
              )
            })}
          </ol>
        </div>
        <footer className="dialog-actions history-workflow-footer">
          <button className="secondary-button" disabled={pending} onClick={onCancel} type="button">
            검증 취소
          </button>
          <button
            className="dialog-primary"
            disabled={pending || !submissionAvailable}
            type="submit"
          >
            {pending ? "선택 저장 중입니다" : "선택한 번호로 계속"}
          </button>
        </footer>
      </form>
    </dialog>
  )
}

type HistoryReviewWorkflowProps = {
  readonly acceptHistoryReviews: AcceptHistoryReviews | undefined
  readonly items: readonly DesktopHistoryReviewItem[]
  readonly onCancel: () => void
  readonly onRerun: () => Promise<DesktopValidationResult | null>
}

export function HistoryReviewWorkflow({
  acceptHistoryReviews,
  items,
  onCancel,
  onRerun,
}: HistoryReviewWorkflowProps) {
  const [error, setError] = useState<string | null>(
    acceptHistoryReviews === undefined
      ? "이력번호 선택 기능을 사용할 수 없습니다. 프로그램을 다시 시작하세요."
      : null,
  )
  const [pending, setPending] = useState(false)

  function cancel() {
    onCancel()
    queueMicrotask(() => document.querySelector<HTMLButtonElement>(".primary-action")?.focus())
  }

  async function accept(decisions: readonly DesktopHistoryReviewDecision[]) {
    if (acceptHistoryReviews === undefined || pending) return
    setPending(true)
    setError(null)
    try {
      const acceptance = await acceptHistoryReviews(decisions)
      if (acceptance.kind === "accepted") {
        await onRerun()
        return
      }
      if (acceptance.reason === "source_changed") {
        setError("원본이 변경되어 선택 항목을 다시 불러왔습니다.")
        await onRerun()
        return
      }
      setError("선택한 이력번호를 저장하지 못했습니다. 다시 선택하세요.")
    } catch {
      setError("이력번호 선택을 저장하지 못했습니다. 다시 시도하세요.")
    } finally {
      setPending(false)
    }
  }

  return (
    <HistoryReviewDialog
      error={error}
      items={items}
      onCancel={cancel}
      onSubmit={(decisions) => void accept(decisions)}
      pending={pending}
      submissionAvailable={acceptHistoryReviews !== undefined}
    />
  )
}
