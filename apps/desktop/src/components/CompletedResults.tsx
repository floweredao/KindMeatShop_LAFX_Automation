import { Columns2 } from "lucide-react"
import type { DesktopValidationResult } from "../../electron/contracts.ts"
import { formatDisplayPath } from "../display-path.ts"
import { InlineAlert } from "./Feedback.tsx"
import { FileResultList } from "./FileResultList.tsx"
import { NoticeList } from "./NoticeList.tsx"

type CompletedValidation = Extract<DesktopValidationResult, { readonly kind: "completed" }>

type CompletedResultsProps = {
  readonly onOpenSplitLabelFolders: () => void
  readonly onStartNewRun: () => void
  readonly result: CompletedValidation
  readonly splitFolderFeedback: {
    readonly message: string
    readonly tone: "error" | "success"
  } | null
  readonly splitFoldersOpening: boolean
}

export function CompletedResults({
  onOpenSplitLabelFolders,
  onStartNewRun,
  result,
  splitFolderFeedback,
  splitFoldersOpening,
}: CompletedResultsProps) {
  const fullyModifiedCount = result.modifiedFiles.length - result.dateOnlyLabels.length
  const outputFoldersReady = (result.outputPath?.trim().length ?? 0) > 0

  return (
    <section aria-label="이번 작업 결과" className="completed-results">
      <section className="work-summary" aria-labelledby="work-summary-title">
        <header className="work-summary-header">
          <div>
            <h2 id="work-summary-title">이번 작업 요약</h2>
            <p>아래 요약과 파일별 상세 내역에서 결과를 확인하세요.</p>
          </div>
          <div className="split-folder-action">
            <button className="secondary-button" onClick={onStartNewRun} type="button">
              새 검증 시작
            </button>
            <button
              className="secondary-button split-folder-button"
              disabled={!outputFoldersReady || splitFoldersOpening}
              onClick={onOpenSplitLabelFolders}
              type="button"
            >
              <Columns2 aria-hidden="true" />
              {splitFoldersOpening ? "폴더 여는 중" : "소고기·돼지고기 폴더 나란히 열기"}
            </button>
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
        {splitFolderFeedback ? (
          <InlineAlert tone={splitFolderFeedback.tone}>{splitFolderFeedback.message}</InlineAlert>
        ) : null}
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
