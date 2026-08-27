import { useEffect, useRef, useState } from "react"
import type { DesktopValidationResult } from "../../electron/contracts.ts"
import { formatDisplayPath } from "../display-path.ts"
import { FileResultList } from "./FileResultList.tsx"
import { NoticeList } from "./NoticeList.tsx"

type CompletedValidation = Extract<DesktopValidationResult, { readonly kind: "completed" }>

type CompletedResultsProps = {
  readonly result: CompletedValidation
}

export function CompletedResults({ result }: CompletedResultsProps) {
  const fullyModifiedCount = result.modifiedFiles.length - result.dateOnlyLabels.length
  const [detailsOpen, setDetailsOpen] = useState(false)
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null) {
      return
    }
    if (detailsOpen && !dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal()
      } else {
        dialog.setAttribute("open", "")
      }
    }
    if (!detailsOpen && dialog.open) {
      if (typeof dialog.close === "function") {
        dialog.close()
      } else {
        dialog.removeAttribute("open")
      }
    }
  }, [detailsOpen])

  return (
    <section aria-label="이번 작업 결과" className="completed-results">
      <section className="work-summary" aria-labelledby="work-summary-title">
        <header className="work-summary-header">
          <div>
            <h2 id="work-summary-title">이번 작업 요약</h2>
            <p>처리 결과를 확인하고, 파일별 내역은 상세 보기에서 확인하세요.</p>
          </div>
          <button className="secondary-button" onClick={() => setDetailsOpen(true)} type="button">
            상세 보기
          </button>
        </header>
        <ul>
          <li>이력번호·날짜 수정 {fullyModifiedCount}</li>
          <li>날짜만 수정 {result.dateOnlyLabels.length}</li>
          <li>수정 제외 {result.failedFiles.length}</li>
        </ul>
        <p className="result-output-path">
          <strong>생성 폴더</strong>
          {result.outputPath === null
            ? "생성된 파일이 없어 출력 폴더를 만들지 않았습니다."
            : formatDisplayPath(result.outputPath)}
        </p>
      </section>

      <dialog
        aria-labelledby="result-details-title"
        className="result-details-dialog"
        onCancel={() => setDetailsOpen(false)}
        onClose={() => setDetailsOpen(false)}
        ref={dialogRef}
      >
        <header className="result-details-header">
          <div>
            <h2 id="result-details-title">이번 작업 상세 내역</h2>
            <p>바꿔야 할 이력번호와 파일별 처리 결과입니다.</p>
          </div>
          <button className="secondary-button" onClick={() => setDetailsOpen(false)} type="button">
            닫기
          </button>
        </header>
        <div className="result-details-content">
          <div className="notice-grid">
            <NoticeList
              emptyMessage="바꿔야 할 이력번호가 없습니다"
              items={result.replacementList}
              loading={false}
              title="바꿔야 할 이력번호"
            />
          </div>
          <FileResultList
            dateOnlyLabels={result.dateOnlyLabels}
            failedFiles={result.failedFiles}
            modifiedFiles={result.modifiedFiles}
          />
        </div>
      </dialog>
    </section>
  )
}
