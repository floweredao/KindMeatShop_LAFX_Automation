import { CircleAlert, CircleCheck, CircleMinus, TriangleAlert } from "lucide-react"
import { useId, useState } from "react"
import type { DesktopCompletedValidationResult } from "../../electron/contracts.ts"
import { formatDisplayPath } from "../display-path.ts"
import { formatMonthDay } from "../label-exceptions.ts"
import { groupProblems, problemGroupCopy } from "../result-groups.ts"
import { InlineAlert } from "./Feedback.tsx"
import { ProblemGroupMark } from "./ProblemGroupMark.tsx"
import {
  ResultDetailsDialog,
  type ResultFilter,
  type ResultRowActions,
} from "./ResultDetailsDialog.tsx"

type CompletedResultsProps = ResultRowActions & {
  readonly completedAt?: string
  readonly detailsOnly?: boolean
  readonly labelCount?: number
  readonly onClose?: () => void
  readonly result: DesktopCompletedValidationResult
}

function daysText(daysRemaining: number): string {
  if (daysRemaining === 0) return "오늘 끝나요"
  return daysRemaining < 0 ? `${-daysRemaining}일 지났어요` : `${daysRemaining}일 남았어요`
}

export function CompletedResults({
  completedAt,
  detailsOnly = false,
  labelCount,
  onClose,
  result,
  ...actions
}: CompletedResultsProps) {
  const titleId = useId()
  const [filter, setFilter] = useState<ResultFilter | null>(detailsOnly ? { kind: "all" } : null)
  const modifiedPaths = new Set(result.modifiedFiles)
  const sourceCount = (source: string) =>
    result.historySources.filter(
      (item) => modifiedPaths.has(item.relativePath) && item.source === source,
    ).length
  const allExcluded =
    result.editedCount === 0 && (result.readyFiles?.length === 0 || result.outputPath === null)
  const problems = groupProblems(result.failedFiles)
  const excludedCount = result.excludedLabelPaths?.length ?? 0
  const total =
    labelCount ?? result.modifiedFiles.length + result.failedFiles.length + excludedCount
  const [firstNotice] = result.replacementList
  const close = () => {
    setFilter(null)
    onClose?.()
  }
  const providers = new Set(
    result.failedFiles.flatMap((file) =>
      file.reason === "history_lookup_failed" ? [file.provider ?? "meatwatch_import"] : [],
    ),
  )
  const retrySummary =
    providers.size === 1
      ? `${providers.has("mtrace_domestic") ? "Mtrace" : "MeatWatch"}에서 답이 안 왔어요. 잠시 뒤 다시 돌리면 돼요.`
      : problemGroupCopy.retry_lookup.summary

  return (
    <section aria-labelledby={titleId} className="completed-results">
      {detailsOnly ? null : (
        <section className="work-summary result-summary">
          <header className="result-summary-heading">
            <h2 id={titleId}>
              {result.correction === undefined ? "이번 작업 결과" : "현장 이력번호 정정 결과"}
            </h2>
            <p>
              {completedAt === undefined ? "오늘" : formatMonthDay(completedAt)} · 라벨 {total}개
            </p>
          </header>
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
                  ? "요청한 이력번호를 넣었어요"
                  : "요청한 이력번호를 넣지 못했어요"}
              </strong>
              <p>
                {result.correction.relativePath} · 요청{" "}
                <code>{result.correction.requestedHistoryNumber}</code> · 라벨{" "}
                {result.correction.appliedHistoryNumber ?? "저장 안 됨"}
              </p>
            </InlineAlert>
          )}
          {allExcluded && result.failedFiles.length === 0 ? (
            <InlineAlert tone="info">고칠 라벨이 없어 기존 파일을 그대로 뒀어요.</InlineAlert>
          ) : null}
          <ul aria-label="처리 결과 수" className="result-summary-cards">
            <li data-tone={result.modifiedFiles.length > 0 ? "ok" : undefined}>
              <span className="result-card-label">
                <CircleCheck aria-hidden="true" />
                완료
              </span>
              <strong className="result-card-count">{result.modifiedFiles.length}</strong>
              <span className="result-card-note">
                {result.modifiedFiles.length > 0 ? "바로 인쇄해도 돼요" : "고친 라벨이 없어요"}
              </span>
            </li>
            <li data-tone={result.failedFiles.length > 0 ? "warn" : undefined}>
              <span className="result-card-label">
                <CircleAlert aria-hidden="true" />
                확인 필요
              </span>
              <strong className="result-card-count">{result.failedFiles.length}</strong>
              <span className="result-card-note">
                {result.failedFiles.length > 0
                  ? "아래 순서대로 처리해 주세요"
                  : "확인할 라벨이 없어요"}
              </span>
            </li>
            <li data-tone="info">
              <span className="result-card-label">
                <CircleMinus aria-hidden="true" />
                예외 라벨
              </span>
              <strong className="result-card-count">{excludedCount}</strong>
              <span className="result-card-note">작업과 소비기한 경고에서 뺐어요</span>
            </li>
          </ul>
          <section aria-label="확인 필요 할 일" className="result-actions panel">
            {problems.length === 0 ? null : (
              <>
                <h3>확인 필요 {result.failedFiles.length}개</h3>
                <ul className="result-action-list">
                  {problems.map(({ files, group }) => {
                    const copy = problemGroupCopy[group]
                    return (
                      <li key={group}>
                        <ProblemGroupMark group={group} />
                        <span className="result-action-text">
                          <strong>
                            {copy.title}{" "}
                            <span className="result-action-count">{files.length}개</span>
                          </strong>
                          <span>{group === "retry_lookup" ? retrySummary : copy.summary}</span>
                        </span>
                        {group === "retry_lookup" && actions.onRetry !== undefined ? (
                          <button
                            className="secondary-button"
                            onClick={actions.onRetry}
                            type="button"
                          >
                            다시 돌리기
                          </button>
                        ) : (
                          <button
                            aria-label={`${copy.title} 라벨 보기`}
                            className="secondary-button"
                            onClick={() => setFilter({ group, kind: "group" })}
                            type="button"
                          >
                            라벨 보기
                          </button>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
            <div className="result-actions-footer">
              {firstNotice === undefined ? (
                <span className="result-replacement" data-tone="ok">
                  <CircleCheck aria-hidden="true" />
                  <strong>교체할 번호 없음</strong>
                </span>
              ) : (
                <span className="result-replacement" data-tone="warn">
                  <TriangleAlert aria-hidden="true" />
                  <strong>교체할 번호 {result.replacementList.length}개</strong>
                  <span>
                    {firstNotice.partName} <code>{firstNotice.historyNumber}</code>
                    {result.replacementList.length > 1
                      ? ` 외 ${result.replacementList.length - 1}개`
                      : ""}{" "}
                    · {daysText(firstNotice.daysRemaining)}
                  </span>
                </span>
              )}
              <button
                className="secondary-button"
                onClick={() => setFilter({ kind: "all" })}
                type="button"
              >
                전체 내역 보기
              </button>
            </div>
          </section>
          <details className="disclosure result-breakdown">
            <summary>
              <span className="disclosure-title">이력번호 출처와 라벨 폴더</span>
            </summary>
            <dl aria-label="이력번호 출처별 수" className="result-source-counts">
              <div>
                <dt>DB 기준·정정 반영</dt>
                <dd>{sourceCount("adoption")}</dd>
              </div>
              <div>
                <dt>직원이 넣은 번호 반영</dt>
                <dd>{sourceCount("external")}</dd>
              </div>
              <div>
                <dt>라벨 번호 검증 사용</dt>
                <dd>{sourceCount("embedded")}</dd>
              </div>
            </dl>
            <p className="result-output-path">
              <span className="result-output-label">라벨 폴더</span>
              {result.outputPath === null ? (
                <span className="result-output-empty">이번 작업에서 수정한 라벨이 없습니다.</span>
              ) : (
                <span className="result-output-value">{formatDisplayPath(result.outputPath)}</span>
              )}
            </p>
          </details>
        </section>
      )}
      {filter === null ? null : (
        <ResultDetailsDialog
          {...actions}
          initialFilter={filter}
          key={JSON.stringify(filter)}
          onClose={close}
          result={result}
        />
      )}
    </section>
  )
}
