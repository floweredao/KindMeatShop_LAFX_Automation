import { useEffect, useRef, useState } from "react"
import type { DesktopHistoryChoice, DesktopHistoryChoicePrompt } from "../../electron/contracts.ts"

export function HistoryChoiceDialog({
  items,
  pending,
  onCancel,
  onSubmit,
}: {
  readonly items: readonly DesktopHistoryChoicePrompt[]
  readonly pending: boolean
  readonly onCancel: () => void
  readonly onSubmit: (choices: readonly DesktopHistoryChoice[]) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [choices, setChoices] = useState<Record<string, string>>({})
  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null || dialog.open) return
    if (typeof dialog.showModal === "function") dialog.showModal()
    else dialog.setAttribute("open", "")
  }, [])
  return (
    <dialog
      ref={dialogRef}
      className="history-workflow-dialog dialog-compact"
      aria-labelledby="history-choice-title"
      aria-describedby="history-choice-description"
      aria-busy={pending}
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
    >
      <header className="result-details-header">
        <div>
          <h2 id="history-choice-title">XLSX 이력번호 선택</h2>
          <p id="history-choice-description">
            도축기간이 같거나 겹칩니다. 이번 작업에 사용할 번호를 선택하세요. 저장된 상품 연결은
            바뀌지 않습니다.
          </p>
        </div>
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit(
            items.map((item) => ({
              relativePath: item.relativePath,
              productMappingKey: item.productMappingKey,
              candidateHistoryNumbers: item.candidateHistoryNumbers,
              historyNumber: choices[item.relativePath] ?? "",
            })),
          )
        }}
      >
        <div className="history-workflow-body">
          {items.map((item) => (
            <fieldset key={item.relativePath} disabled={pending}>
              <legend>{item.relativePath}</legend>
              {item.options.map((option) => (
                <label className="history-option" key={option.historyNumber}>
                  <input
                    type="radio"
                    name={item.relativePath}
                    required
                    value={option.historyNumber}
                    checked={choices[item.relativePath] === option.historyNumber}
                    onChange={() =>
                      setChoices((current) => ({
                        ...current,
                        [item.relativePath]: option.historyNumber,
                      }))
                    }
                  />
                  <span>
                    <code>{option.historyNumber}</code> · 도축{" "}
                    <time className="history-chip">{option.slaughterStartDate}</time>
                    {option.slaughterEndDate === null ? null : (
                      <>
                        {" ~ "}
                        <time className="history-chip">{option.slaughterEndDate}</time>
                      </>
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        <footer className="dialog-actions">
          <button className="secondary-button" type="button" disabled={pending} onClick={onCancel}>
            취소
          </button>
          <button
            className="dialog-primary"
            type="submit"
            disabled={
              pending ||
              items.some(
                (item) =>
                  !item.options.some(
                    (option) => option.historyNumber === choices[item.relativePath],
                  ),
              )
            }
          >
            {pending ? "재검증 중입니다" : "선택하고 다시 검증"}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
