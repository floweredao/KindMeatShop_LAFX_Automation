import { BadgeCheck, CircleX } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import type { DesktopValidationResult } from "../../electron/contracts.ts"
import { formatDisplayPath } from "../display-path.ts"
import { InlineAlert } from "./Feedback.tsx"
import { FailureReason, FileResultList, failureReasonLabel } from "./FileResultList.tsx"
import { NoticeList } from "./NoticeList.tsx"

type CompletedValidation = Extract<DesktopValidationResult, { readonly kind: "completed" }>

type CompletedResultsProps = {
  readonly result: CompletedValidation
  readonly detailsOnly?: boolean
  readonly onClose?: () => void
}

const correctionStatusLabels = {
  applied: "반영함",
  not_applied: "반영하지 않음",
  not_published: "라벨에 저장하지 못함",
} as const

export function CompletedResults({ result, detailsOnly = false, onClose }: CompletedResultsProps) {
  const summaryTitleId = useId()
  const detailsTitleId = useId()
  const modifiedPaths = new Set(result.modifiedFiles)
  const adoptionCount = result.historySources.filter(
    (item) => modifiedPaths.has(item.relativePath) && item.source === "adoption",
  ).length
  const externalCount = result.historySources.filter(
    (item) => modifiedPaths.has(item.relativePath) && item.source === "external",
  ).length
  const embeddedCount = result.historySources.filter(
    (item) => modifiedPaths.has(item.relativePath) && item.source === "embedded",
  ).length
  const allExcluded =
    result.editedCount === 0 && (result.readyFiles?.length === 0 || result.outputPath === null)
  const highlightedFailures = result.failedFiles.slice(0, 3)
  const partialFailures = allExcluded ? [] : highlightedFailures
  const highlightedNotices = result.replacementList.slice(0, 3)
  const [detailsOpen, setDetailsOpen] = useState(detailsOnly)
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
      {detailsOnly ? null : (
        <section className="work-summary" aria-labelledby={summaryTitleId}>
          <header className="work-summary-header panel-header">
            <div>
              <h2 id={summaryTitleId}>
                {result.correction === undefined ? "이번 작업 요약" : "현장 이력번호 정정 결과"}
              </h2>
              <p>처리 결과를 확인하고, 파일별 내역은 상세 보기에서 확인하세요.</p>
            </div>
            <button className="secondary-button" onClick={() => setDetailsOpen(true)} type="button">
              상세 보기
            </button>
          </header>
          <div className="work-summary-body">
            {result.historyPersistenceWarning === undefined ? null : (
              <InlineAlert tone="error">
                <strong>완료 내역이 저장되지 않았습니다</strong>
                <p>{result.historyPersistenceWarning}</p>
              </InlineAlert>
            )}
            {result.correction === undefined ? null : (
              <InlineAlert tone={result.correction.status === "applied" ? "success" : "warning"}>
                <strong>
                  {result.correction.status === "applied"
                    ? "요청한 이력번호 반영 확인"
                    : "요청한 이력번호가 반영되지 않았습니다"}
                </strong>
                <p>
                  {result.correction.relativePath} · 요청 {result.correction.requestedHistoryNumber}{" "}
                  · 출력 {result.correction.appliedHistoryNumber ?? "발행 안 됨"}
                </p>
              </InlineAlert>
            )}
            {allExcluded ? (
              <InlineAlert tone="error">
                <strong>수정된 라벨이 없습니다</strong>
                <p>
                  {result.failedFiles.length > 0
                    ? "안전 기준을 통과하지 못해 모든 라벨이 제외되었습니다."
                    : "선택한 범위에 수정할 라벨이 없어 기존 파일을 그대로 두었습니다."}
                </p>
                <ul className="result-highlight-list result-path-list">
                  {highlightedFailures.map((failure) => (
                    <li key={failure.relativePath}>{failure.relativePath}</li>
                  ))}
                </ul>
                {result.failedFiles.length > highlightedFailures.length ? (
                  <small>외 {result.failedFiles.length - highlightedFailures.length}개</small>
                ) : null}
              </InlineAlert>
            ) : highlightedNotices.length > 0 ? (
              <InlineAlert tone="warning">
                <strong>이력번호 교체 시점을 확인하세요</strong>
                <ul className="result-highlight-list">
                  {highlightedNotices.map((notice) => (
                    <li key={`${notice.historyNumber}-${notice.practicalExpiry}`}>
                      <span className="result-highlight-product">
                        {notice.partName} <code>{notice.historyNumber}</code>
                      </span>
                      <span>
                        최대 소비기한{" "}
                        <span className="result-highlight-days">
                          {notice.daysRemaining === 0 ? (
                            "오늘 끝남"
                          ) : (
                            <>
                              <span className="result-highlight-number">
                                {Math.abs(notice.daysRemaining)}
                              </span>
                              {notice.daysRemaining < 0 ? "일 지남" : "일 남음"}
                            </>
                          )}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                {result.replacementList.length > highlightedNotices.length ? (
                  <small>외 {result.replacementList.length - highlightedNotices.length}건</small>
                ) : null}
              </InlineAlert>
            ) : null}
            <dl aria-label="검증 처리 수" className="work-summary-counts">
              <div data-tone={result.modifiedFiles.length > 0 ? "ok" : undefined}>
                <dt>
                  <BadgeCheck aria-hidden="true" />
                  검증 완료
                </dt>
                <dd>{result.modifiedFiles.length}</dd>
              </div>
              <div data-tone={result.failedFiles.length > 0 ? "block" : undefined}>
                <dt>
                  {result.failedFiles.length > 0 ? <CircleX aria-hidden="true" /> : null}
                  검증 실패
                </dt>
                <dd>{result.failedFiles.length}</dd>
              </div>
              <div>
                <dt>수동 제외</dt>
                <dd data-value={result.excludedLabelPaths === undefined ? "missing" : undefined}>
                  {result.excludedLabelPaths?.length ?? "기록 없음"}
                </dd>
              </div>
            </dl>
            {partialFailures.length === 0 ? null : (
              <section className="result-failures" aria-label="수정하지 못한 라벨">
                <h3>수정하지 못한 라벨 {result.failedFiles.length}개</h3>
                <ul>
                  {partialFailures.map((failure) => (
                    <li key={failure.relativePath}>
                      <span className="file-result-path">{failure.relativePath}</span>
                      <small className="file-result-reason">
                        <FailureReason reason={failureReasonLabel(failure)} />
                      </small>
                    </li>
                  ))}
                </ul>
                {result.failedFiles.length > partialFailures.length ? (
                  <small>
                    외 {result.failedFiles.length - partialFailures.length}개는 상세 보기에서
                    확인하세요.
                  </small>
                ) : null}
              </section>
            )}
            <details className="disclosure result-breakdown">
              <summary>
                <span className="disclosure-title">이력번호 출처와 라벨 폴더</span>
              </summary>
              <dl aria-label="이력번호 출처별 수" className="result-source-counts">
                <div>
                  <dt>DB 기준·정정 반영</dt>
                  <dd>{adoptionCount}</dd>
                </div>
                <div>
                  <dt>직원이 넣은 번호 반영</dt>
                  <dd>{externalCount}</dd>
                </div>
                <div>
                  <dt>라벨 번호 검증 사용</dt>
                  <dd>{embeddedCount}</dd>
                </div>
              </dl>
              <p className="result-output-path">
                <span className="result-output-label">라벨 폴더</span>
                {result.outputPath === null ? (
                  <span className="result-output-empty">이번 작업에서 수정한 라벨이 없습니다.</span>
                ) : (
                  <span className="result-output-value">
                    {formatDisplayPath(result.outputPath)}
                  </span>
                )}
              </p>
            </details>
          </div>
        </section>
      )}

      <dialog
        aria-labelledby={detailsTitleId}
        className="result-details-dialog"
        onCancel={() => {
          setDetailsOpen(false)
          onClose?.()
        }}
        onClose={() => {
          setDetailsOpen(false)
          onClose?.()
        }}
        ref={dialogRef}
      >
        <header className="result-details-header">
          <div>
            <h2 id={detailsTitleId}>이번 작업 상세 내역</h2>
            <p>바꿔야 할 이력번호와 파일별 처리 결과입니다.</p>
          </div>
          <button
            className="secondary-button"
            onClick={() => {
              setDetailsOpen(false)
              onClose?.()
            }}
            type="button"
          >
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
          <section aria-label="수동 제외 내역">
            <h3>수동 제외</h3>
            {result.excludedLabelPaths === undefined ? (
              <p>기록 없음</p>
            ) : (
              <ul>
                {result.excludedLabelPaths.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            )}
          </section>
          {result.correction === undefined ? null : (
            <p>
              정정 결과: {correctionStatusLabels[result.correction.status]} · 요청{" "}
              {result.correction.requestedHistoryNumber} · 출력{" "}
              {result.correction.appliedHistoryNumber ?? "발행 안 됨"}
            </p>
          )}
          <FileResultList
            failedFiles={result.failedFiles}
            historySources={result.historySources}
            modifiedFiles={result.modifiedFiles}
          />
        </div>
      </dialog>
    </section>
  )
}
