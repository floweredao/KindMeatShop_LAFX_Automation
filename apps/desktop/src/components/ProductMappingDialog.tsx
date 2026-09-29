import { useEffect, useRef, useState } from "react"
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
  readonly saving: boolean
}

export function ProductMappingDialog({
  error,
  mapping,
  onCancel,
  onSelect,
  saving,
}: ProductMappingDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState("")
  const candidates = mapping.candidates.filter((candidate) =>
    `${candidate.category} ${candidate.productName} ${candidate.origin}`
      .normalize("NFKC")
      .toLocaleLowerCase()
      .includes(query.normalize("NFKC").toLocaleLowerCase().trim()),
  )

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
      className="result-details-dialog"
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
      <header className="result-details-header">
        <div>
          <h2 id="mapping-dialog-title">상품 연결 확인</h2>
          <p id="mapping-dialog-description">
            {mapping.relativePath}에 사용할 XLSX 품목·상품·원산지를 선택하세요.
          </p>
        </div>
        <label className="history-field" htmlFor="product-link-search">
          <span>XLSX 상품 검색</span>
          <input
            id="product-link-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            disabled={saving}
          />
        </label>
      </header>
      <div className="result-details-content">
        {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}
        <p>정규화한 라벨명: {mapping.normalizedName ?? "확인 안 됨"}</p>
        {candidates.length === 0 ? (
          <p>연결 가능한 상품이 없습니다. XLSX 품목·축종·원산지를 확인하세요.</p>
        ) : null}
        <ul className="mapping-candidate-list">
          {candidates.map((candidate) => {
            const historyNumbers = new Set(
              mapping.candidateDetails?.find(
                (detail) =>
                  detail.identity.category === candidate.category &&
                  detail.identity.productName === candidate.productName &&
                  detail.identity.origin === candidate.origin,
              )?.historyNumbers,
            )
            return (
              <li
                key={`${candidate.category}\u0000${candidate.productName}\u0000${candidate.origin}`}
              >
                <dl>
                  <div>
                    <dt>품목</dt>
                    <dd>{candidate.category}</dd>
                  </div>
                  <div>
                    <dt>상품</dt>
                    <dd>{candidate.productName}</dd>
                  </div>
                  <div>
                    <dt>원산지</dt>
                    <dd>{candidate.origin}</dd>
                  </div>
                  <div>
                    <dt>현재 XLSX 이력번호</dt>
                    <dd>
                      {historyNumbers.size === 0
                        ? "등록 없음"
                        : [...historyNumbers].map((historyNumber) => (
                            <code key={historyNumber}>{historyNumber}</code>
                          ))}
                    </dd>
                  </div>
                </dl>
                <button
                  className="secondary-button"
                  disabled={saving}
                  onClick={() => onSelect(candidate)}
                  type="button"
                >
                  {saving ? "저장 중입니다" : `${candidate.origin} ${candidate.productName} 선택`}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
      <footer className="dialog-actions">
        <button className="secondary-button" disabled={saving} onClick={onCancel} type="button">
          취소
        </button>
      </footer>
    </dialog>
  )
}
