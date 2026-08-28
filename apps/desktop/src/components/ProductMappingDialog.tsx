import { useEffect, useRef } from "react"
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
      ref={dialogRef}
    >
      <header className="result-details-header">
        <div>
          <h2 id="mapping-dialog-title">상품 연결 확인</h2>
          <p id="mapping-dialog-description">
            {mapping.relativePath}에 사용할 XLSX 품목·상품·원산지를 선택하세요.
          </p>
        </div>
      </header>
      <div className="result-details-content">
        {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}
        <ul className="mapping-candidate-list">
          {mapping.candidates.map((candidate) => (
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
              </dl>
              <button
                className="product-primary-button"
                disabled={saving}
                onClick={() => onSelect(candidate)}
                type="button"
              >
                {saving ? "저장 중입니다" : `${candidate.origin} ${candidate.productName} 선택`}
              </button>
            </li>
          ))}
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
