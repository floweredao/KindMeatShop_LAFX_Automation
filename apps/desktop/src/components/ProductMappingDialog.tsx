import { X } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import type { DesktopValidationResult } from "../../electron/contracts.ts"
import { InlineAlert } from "./Feedback.tsx"

type MappingResult = Extract<DesktopValidationResult, { readonly kind: "mapping_required" }>
type Mapping = MappingResult["mappings"][number]
type Candidate = Mapping["candidates"][number]

type ProductMappingDialogProps = {
  readonly error: string | null
  readonly mapping: Mapping
  readonly onCancel: () => void
  readonly onSelect: (candidate: Candidate) => void
  /** Present while a run is paused on a queue of labels; absent when editing a saved link. */
  readonly onSkip?: () => void
  readonly position?: { readonly index: number; readonly total: number }
  readonly saving: boolean
}

const searchThreshold = 6

function candidateKey(candidate: Candidate): string {
  return `${candidate.category}\u0000${candidate.productName}\u0000${candidate.origin}`
}

export function ProductMappingDialog({
  error,
  mapping,
  onCancel,
  onSelect,
  onSkip,
  position,
  saving,
}: ProductMappingDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const searchId = useId()
  const [query, setQuery] = useState("")
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const running = onSkip !== undefined
  const fileName = mapping.relativePath.split("/").at(-1) ?? mapping.relativePath
  const candidates = mapping.candidates.filter((candidate) =>
    `${candidate.category} ${candidate.productName} ${candidate.origin}`
      .normalize("NFKC")
      .toLocaleLowerCase()
      .includes(query.normalize("NFKC").toLocaleLowerCase().trim()),
  )
  const selected = mapping.candidates.find((candidate) => candidateKey(candidate) === selectedKey)
  const remaining = position === undefined ? 0 : position.total - position.index

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null || dialog.open) return
    if (typeof dialog.showModal === "function") dialog.showModal()
    else dialog.setAttribute("open", "")
  }, [])

  return (
    <dialog
      aria-describedby="mapping-dialog-description"
      aria-labelledby="mapping-dialog-title"
      className="history-workflow-dialog product-pick-dialog dialog-compact"
      onCancel={(event) => {
        event.preventDefault()
        if (!saving) onCancel()
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !saving) {
          event.preventDefault()
          onCancel()
        }
      }}
      ref={dialogRef}
    >
      <header className="product-pick-header">
        <div>
          <h2 id="mapping-dialog-title">이 라벨은 어떤 상품인가요?</h2>
          <p id="mapping-dialog-description">
            {mapping.candidates.length === 0
              ? "관리대장에서 이 라벨에 맞는 상품을 찾지 못했어요. 관리대장의 품목·원산지를 확인해 주세요."
              : `관리대장에 비슷한 상품이 ${mapping.candidates.length}개 있어요. 하나를 고르면 다음부터는 묻지 않아요.`}
          </p>
          <span className="product-pick-file">{fileName}</span>
        </div>
        <button
          aria-label={running ? "작업 멈추기" : "닫기"}
          className="icon-button"
          disabled={saving}
          onClick={onCancel}
          type="button"
        >
          <X aria-hidden="true" />
        </button>
      </header>
      <div className="history-workflow-body product-pick-body">
        {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}
        {mapping.candidates.length > searchThreshold ? (
          <label className="history-field" htmlFor={searchId}>
            <span>상품 찾기</span>
            <input
              disabled={saving}
              id={searchId}
              onChange={(event) => setQuery(event.target.value)}
              type="search"
              value={query}
            />
          </label>
        ) : null}
        {mapping.candidates.length > 0 && candidates.length === 0 ? (
          <p>찾는 이름의 상품이 없어요.</p>
        ) : null}
        <fieldset className="product-pick-options">
          <legend className="sr-only">관리대장 상품</legend>
          {candidates.map((candidate) => {
            const key = candidateKey(candidate)
            const historyNumbers = [
              ...new Set(
                mapping.candidateDetails?.find(
                  (detail) =>
                    detail.identity.category === candidate.category &&
                    detail.identity.productName === candidate.productName &&
                    detail.identity.origin === candidate.origin,
                )?.historyNumbers,
              ),
            ]
            return (
              <label className="product-pick-option" key={key}>
                <input
                  checked={selectedKey === key}
                  disabled={saving}
                  name="product-pick"
                  onChange={() => setSelectedKey(key)}
                  type="radio"
                  value={key}
                />
                <span>
                  <strong>
                    {candidate.category} · {candidate.productName} · {candidate.origin}
                  </strong>
                  <small>
                    {historyNumbers.length === 0 ? (
                      "관리대장에 이력번호 없음"
                    ) : (
                      <>
                        이력번호{" "}
                        {historyNumbers.map((historyNumber) => (
                          <code key={historyNumber}>{historyNumber}</code>
                        ))}
                      </>
                    )}
                  </small>
                </span>
              </label>
            )
          })}
        </fieldset>
      </div>
      <footer className="dialog-actions product-pick-footer">
        {position === undefined ? null : (
          <small className="product-pick-progress">
            {position.index} / {position.total}
            {remaining > 0 ? ` · 남은 라벨 ${remaining}개도 이어서 물어봐요` : ""}
          </small>
        )}
        {onSkip === undefined ? (
          <button className="secondary-button" disabled={saving} onClick={onCancel} type="button">
            취소
          </button>
        ) : (
          <button className="secondary-button" disabled={saving} onClick={onSkip} type="button">
            이 라벨 건너뛰기
          </button>
        )}
        <button
          className="dialog-primary"
          disabled={saving || selected === undefined}
          onClick={() => {
            if (selected !== undefined) onSelect(selected)
          }}
          type="button"
        >
          {saving ? "저장하고 있어요" : running ? "연결하고 계속" : "연결하기"}
        </button>
      </footer>
    </dialog>
  )
}
