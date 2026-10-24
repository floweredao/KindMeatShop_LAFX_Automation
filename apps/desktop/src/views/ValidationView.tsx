import {
  CircleCheck,
  CircleX,
  ClipboardList,
  Files,
  FolderOpen,
  RotateCcw,
  TriangleAlert,
} from "lucide-react"
import type {
  DesktopCompletionHistoryEntry,
  DesktopConnection,
  DesktopHistoryCorrection,
  DesktopSettings,
  DesktopValidationProgress,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../../electron/contracts.ts"
import { type ActionState, PrimaryActionButton } from "../components/ActionButton.tsx"
import { CompletedResults } from "../components/CompletedResults.tsx"
import { CompletionHistory } from "../components/CompletionHistory.tsx"
import type { ExclusionLabelListState } from "../components/ExclusionLabelList.tsx"
import { InlineAlert } from "../components/Feedback.tsx"
import { HistoryCorrectionHeader } from "../components/HistoryCorrectionDialog.tsx"
import { HistoryReviewWorkflow } from "../components/HistoryReviewDialog.tsx"
import { IndividualLabelPicker } from "../components/IndividualLabelPicker.tsx"
import { ReadinessGroup, ReadinessStep } from "../components/Readiness.tsx"
import type { ValidationMode } from "../components/ValidationModeTabs.tsx"
import { ValidationProgress } from "../components/ValidationProgress.tsx"

type ValidationViewProps = {
  readonly actionState: ActionState
  readonly connection: DesktopConnection
  readonly completionHistory: readonly DesktopCompletionHistoryEntry[]
  readonly completionHistoryError: string | null
  readonly excludedLabelCount: number
  readonly excludedLabelPaths?: readonly string[]
  readonly individualLabelPath: string
  readonly labelList: ExclusionLabelListState
  readonly mode: ValidationMode
  readonly onAcceptHistoryReviews: KindMeatDesktopApi["acceptHistoryReviews"]
  readonly onChooseIndividualLabel: () => void
  readonly onClearHistory: () => Promise<void>
  readonly onOpenHistoryOutput: (entryId: string) => void
  readonly onRun: (
    historyCorrection?: DesktopHistoryCorrection,
    exclusionOverride?: boolean,
  ) => Promise<DesktopValidationResult | null>
  readonly onStartNewRun: () => void
  readonly progress?: DesktopValidationProgress | null
  readonly result: DesktopValidationResult | null
  readonly settings: DesktopSettings
}

export function ValidationView({
  actionState,
  connection,
  completionHistory,
  completionHistoryError,
  excludedLabelCount,
  excludedLabelPaths,
  individualLabelPath,
  labelList,
  mode,
  onAcceptHistoryReviews,
  onChooseIndividualLabel,
  onClearHistory,
  onOpenHistoryOutput,
  onRun,
  onStartNewRun,
  progress = null,
  result,
  settings,
}: ValidationViewProps) {
  const connected = connection.kind === "connected"
  const coreReady = settings.labelFolder.trim() !== ""
  const individualReady = mode === "bulk" || individualLabelPath.trim() !== ""
  const listReady = mode === "individual" || labelList.kind === "loaded"
  const validationRunning = actionState === "loading"
  const completed = result?.kind === "completed" ? result : null
  const review = result?.kind === "history_review_required" ? result : null
  const correctionPaths = labelList.kind === "loaded" ? labelList.relativePaths : []
  const normalizedIndividualPath = individualLabelPath.replaceAll("\\", "/")
  const correctionInitialPath =
    mode === "individual"
      ? (correctionPaths.find((path) => normalizedIndividualPath.endsWith(`/${path}`)) ?? "")
      : ""
  const allExcluded =
    completed !== null &&
    completed.editedCount === 0 &&
    (completed.readyFiles?.length === 0 || completed.outputPath === null)
  const replacementWarning =
    completed !== null && !allExcluded && completed.replacementList.length > 0
  const partialFailure = completed !== null && !allExcluded && completed.failedFiles.length > 0
  const actionDisabled = completed !== null || !coreReady || !individualReady || !listReady
  const pathState = completed === null ? "selected" : "ready"
  const sourcesReady = coreReady
  const listedCount = labelList.kind === "loaded" ? labelList.relativePaths.length : null
  const actionGuidance = completed
    ? null
    : actionDisabled
      ? "설정에서 라벨 폴더를 지정하고 수정할 대상을 선택하세요."
      : connected
        ? mode === "individual"
          ? "선택한 라벨 하나를 백업한 뒤 같은 파일에 반영합니다."
          : null
        : "API 연결은 실행할 때 다시 확인합니다. 확인되지 않으면 라벨을 바꾸지 않고 중단합니다."

  const resultsPanel = (
    <div className="validation-results panel">
      {completed ? (
        <>
          <CompletedResults result={completed} />
          {completed.outputPath !== null && completed.completionEntryId !== undefined ? (
            <button
              className="secondary-button result-output-open"
              type="button"
              onClick={() => onOpenHistoryOutput(completed.completionEntryId ?? "")}
            >
              <FolderOpen aria-hidden="true" />
              수정한 라벨 폴더 열기
            </button>
          ) : null}
        </>
      ) : (
        <section aria-label="이번 작업 결과" className="completed-results" data-empty="true">
          <section className="work-summary" aria-labelledby="work-summary-title">
            <header className="work-summary-header work-summary-empty">
              <span className="work-summary-empty-mark" aria-hidden="true">
                <ClipboardList />
              </span>
              <div>
                <h2 id="work-summary-title">이번 작업 요약</h2>
                <p>수정을 마치면 이곳에 처리 결과와 파일별 내역이 표시됩니다.</p>
              </div>
            </header>
          </section>
        </section>
      )}
    </div>
  )

  return (
    <section className="product-page validation-page" data-mode={mode}>
      <header className="page-heading product-heading">
        <h1 tabIndex={-1}>{mode === "bulk" ? "전체 라벨 수정" : "개별 라벨 수정"}</h1>
        <p className="page-description">
          선택한 라벨을 검증하고 백업한 뒤, 같은 파일의 날짜와 이력번호를 수정합니다.
        </p>
      </header>
      <p className="sr-only" role="status" aria-atomic="true">
        {actionState === "success"
          ? "수정을 마쳤습니다."
          : actionState === "error"
            ? "라벨 검증을 완료하지 못했습니다."
            : actionState === "loading"
              ? "라벨 검증을 시작했습니다."
              : ""}
      </p>

      <div className="validation-page-layout">
        <section className="validation-workbench" aria-labelledby="validation-workbench-title">
          {completed ? (
            <div
              aria-label={allExcluded ? "수정된 라벨 없음" : "라벨 수정 완료"}
              className="completion-summary"
              data-tone={
                allExcluded ? "error" : replacementWarning || partialFailure ? "warning" : "success"
              }
              role="status"
            >
              {allExcluded ? (
                <CircleX aria-hidden="true" />
              ) : replacementWarning || partialFailure ? (
                <TriangleAlert aria-hidden="true" />
              ) : (
                <CircleCheck aria-hidden="true" />
              )}
              <span>
                <strong>
                  {allExcluded
                    ? "수정된 라벨 없음"
                    : replacementWarning
                      ? "라벨 수정 완료 · 교체 확인 필요"
                      : partialFailure
                        ? "라벨 수정 완료 · 일부 제외"
                        : "라벨 수정 완료"}
                </strong>
                <small>
                  {allExcluded
                    ? completed.failedFiles.length > 0
                      ? "모든 라벨이 제외되었습니다. 아래 작업 요약에서 대상과 이유를 확인하세요."
                      : "선택한 범위에 수정할 라벨이 없어 기존 파일을 그대로 두었습니다."
                    : `라벨 ${completed.modifiedFiles.length}개를 고쳤습니다.${
                        completed.failedFiles.length > 0
                          ? ` ${completed.failedFiles.length}개는 이전 내용 그대로입니다.`
                          : ""
                      }${replacementWarning ? " 교체할 이력번호를 아래에서 확인하세요." : ""}`}
                </small>
              </span>
            </div>
          ) : null}
          {completed ? resultsPanel : null}
          <div className="run-column panel">
            <HistoryCorrectionHeader
              disabled={
                validationRunning ||
                completed !== null ||
                correctionPaths.length === 0 ||
                (mode === "individual" && correctionInitialPath === "")
              }
              {...(excludedLabelPaths === undefined
                ? {}
                : { excludedRelativePaths: excludedLabelPaths })}
              initialRelativePath={correctionInitialPath}
              onSubmit={onRun}
              relativePaths={correctionPaths}
            />

            {completed ? null : (
              <div className="run-scope">
                {mode === "individual" ? (
                  <IndividualLabelPicker
                    disabled={validationRunning}
                    onChoose={onChooseIndividualLabel}
                    path={individualLabelPath}
                  />
                ) : (
                  <p className="run-scope-note">
                    <Files aria-hidden="true" />
                    {listedCount === null
                      ? "라벨 폴더 안의 모든 라벨을 검증합니다."
                      : `라벨 폴더 안의 라벨 ${listedCount}개를 모두 검증합니다.`}
                  </p>
                )}
                {mode === "bulk" && excludedLabelCount > 0 ? (
                  <InlineAlert tone="info">
                    설정에서 제외한 라벨 {excludedLabelCount}개는 이번 작업에서 건너뜁니다.
                  </InlineAlert>
                ) : null}
              </div>
            )}

            <div className="validation-action">
              {completed ? (
                <button className="primary-action" onClick={onStartNewRun} type="button">
                  <span className="action-label">
                    <RotateCcw aria-hidden="true" />새 라벨 수정 시작
                  </span>
                </button>
              ) : (
                <PrimaryActionButton
                  disabled={actionDisabled}
                  onClick={() => void onRun()}
                  state={actionState}
                />
              )}
              {actionGuidance === null ? null : <p className="action-guidance">{actionGuidance}</p>}
              {validationRunning ? <ValidationProgress progress={progress} /> : null}
            </div>

            {result?.kind === "blocked" ? (
              <div className="validation-blocked">
                <InlineAlert tone="error">
                  {result.issue === undefined ? (
                    result.message
                  ) : (
                    <div className="label-safety-issue" data-change-kind={result.issue.changeKind}>
                      <strong>{result.message}</strong>
                      <p className="label-safety-path">
                        <span>문제 파일</span>
                        {result.issue.relativePath}
                      </p>
                      <ol aria-label="해결 방법">
                        <li>
                          실수로 바뀐 경우, 설정의 백업에서 해당 라벨을 복원한 뒤 다시 시도하세요.
                        </li>
                        <li>
                          의도한 상품명·디자인 변경이면, 변경 내용을 확인한 뒤 라벨 양식을 다시
                          등록하세요.
                        </li>
                      </ol>
                    </div>
                  )}
                </InlineAlert>
              </div>
            ) : null}

            <details className="disclosure readiness-disclosure" open={!sourcesReady}>
              <summary>
                <span className="disclosure-title">데이터 소스</span>
                <span className="disclosure-summary-detail">
                  {sourcesReady
                    ? settings.inventoryWorkbook
                      ? "라벨 폴더·이력번호 XLSX 선택됨"
                      : "라벨 폴더 선택됨 · XLSX 없이 라벨 번호 사용"
                    : "라벨 폴더 설정 필요"}
                </span>
              </summary>
              <ReadinessGroup>
                <ReadinessStep
                  detail={settings.labelFolder || "설정에서 라벨 폴더를 선택하세요"}
                  kind="folder"
                  label="라벨 폴더"
                  state={settings.labelFolder ? pathState : "required"}
                />
                <ReadinessStep
                  detail={
                    settings.inventoryWorkbook ||
                    "선택하지 않으면 라벨에 적힌 기존 이력번호를 사용합니다"
                  }
                  kind="workbook"
                  label="이력번호 XLSX"
                  state={settings.inventoryWorkbook ? pathState : "optional"}
                />
              </ReadinessGroup>
            </details>
          </div>

          {completed ? null : resultsPanel}
          <CompletionHistory
            clearDisabled={validationRunning}
            entries={completionHistory}
            error={completionHistoryError}
            onClear={onClearHistory}
            onOpenOutput={onOpenHistoryOutput}
          />
        </section>
      </div>
      {review === null ? null : (
        <HistoryReviewWorkflow
          acceptHistoryReviews={onAcceptHistoryReviews}
          items={review.items}
          onCancel={onStartNewRun}
          onRerun={() => onRun()}
        />
      )}
    </section>
  )
}
