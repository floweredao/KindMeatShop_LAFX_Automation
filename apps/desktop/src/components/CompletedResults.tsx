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

  return (
    <section aria-label="이번 작업 결과" className="completed-results">
      <p className="completion-message">
        <strong>수정을 마쳤습니다.</strong>
        <span>결과를 확인한 뒤 새 검증을 시작할 수 있습니다.</span>
      </p>
      <section className="work-summary" aria-labelledby="work-summary-title">
        <header className="work-summary-header">
          <div>
            <h2 id="work-summary-title">이번 작업 요약</h2>
            <p>아래 요약과 파일별 상세 내역에서 결과를 확인하세요.</p>
          </div>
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
    </section>
  )
}
