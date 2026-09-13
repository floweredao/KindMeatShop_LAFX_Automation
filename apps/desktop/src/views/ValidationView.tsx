import { CircleCheck, CircleX, TriangleAlert } from "lucide-react"
import type {
  DesktopCompletionHistoryEntry,
  DesktopConnection,
  DesktopHistoryCorrection,
  DesktopSettings,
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
  result,
  settings,
}: ValidationViewProps) {
  const connected = connection.kind === "connected"
  const archiveReady = settings.archiveDirectory.trim() !== ""
  const coreReady =
    archiveReady && settings.labelFolder.trim() !== "" && settings.outputDirectory.trim() !== ""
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
  const actionDisabled = completed !== null || !coreReady || !individualReady || !listReady
  const pathState = completed === null ? "selected" : "ready"
  const actionGuidance = completed
    ? "완료 내역은 새 라벨 수정을 시작할 때까지 유지됩니다."
    : actionDisabled
      ? archiveReady
        ? "설정에서 필수 폴더와 수정 범위에 필요한 항목을 준비하세요."
        : "설정에서 아카이브 폴더를 선택하세요."
      : connected
        ? mode === "individual"
          ? "선택한 라벨 하나만 새 파일로 만듭니다."
          : null
        : "API 연결은 실행할 때 다시 확인합니다. 확인되지 않으면 원본을 바꾸지 않고 중단합니다."

  return (
    <section className="product-page">
      <header className="page-heading product-heading">
        <p className="eyebrow">LABEL SAFETY</p>
        <h1 tabIndex={-1}>{mode === "bulk" ? "전체 라벨 수정" : "개별 라벨 수정"}</h1>
        <p className="page-description">
          원본 라벨은 읽기만 하고, 선택한 범위의 날짜와 이력번호만 바꾼 새 파일을 만듭니다.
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
          <CompletionHistory
            clearDisabled={validationRunning}
            entries={completionHistory}
            error={completionHistoryError}
            onClear={onClearHistory}
            onOpenOutput={onOpenHistoryOutput}
          />
          <div className="validation-results">
            {completed ? (
              <>
                <CompletedResults result={completed} />
                {completed.outputPath !== null && completed.completionEntryId !== undefined ? (
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => onOpenHistoryOutput(completed.completionEntryId ?? "")}
                  >
                    이번 출력 폴더 열기
                  </button>
                ) : null}
              </>
            ) : (
              <section aria-label="이번 작업 결과" className="completed-results" data-empty="true">
                <section className="work-summary" aria-labelledby="work-summary-title">
                  <header className="work-summary-header">
                    <div>
                      <h2 id="work-summary-title">이번 작업 요약</h2>
                      <p>수정을 시작하면 이곳에 처리 결과와 파일별 내역이 표시됩니다.</p>
                    </div>
                  </header>
                </section>
              </section>
            )}
          </div>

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

          {mode === "individual" ? (
            <IndividualLabelPicker
              disabled={validationRunning}
              onChoose={onChooseIndividualLabel}
              path={individualLabelPath}
            />
          ) : excludedLabelCount > 0 ? (
            <InlineAlert tone="info">
              설정에서 제외한 라벨 {excludedLabelCount}개는 이번 작업에서 건너뜁니다.
            </InlineAlert>
          ) : null}

          <div className="validation-action">
            {completed ? (
              <button className="primary-action" onClick={onStartNewRun} type="button">
                새 라벨 수정 시작
              </button>
            ) : (
              <PrimaryActionButton
                disabled={actionDisabled}
                onClick={() => void onRun()}
                state={actionState}
              />
            )}
            {actionGuidance === null ? null : <p className="action-guidance">{actionGuidance}</p>}
          </div>

          <div className="validation-command">
            {completed ? (
              <div
                aria-label={allExcluded ? "수정된 라벨 없음" : "라벨 수정 완료"}
                className="completion-summary"
                data-tone={allExcluded ? "error" : replacementWarning ? "warning" : "success"}
                role="status"
              >
                {allExcluded ? (
                  <CircleX aria-hidden="true" />
                ) : replacementWarning ? (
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
                        : "라벨 수정 완료"}
                  </strong>
                  <small>
                    {allExcluded
                      ? completed.failedFiles.length > 0
                        ? "모든 라벨이 제외되었습니다. 위 작업 요약에서 대상과 상세 이유를 확인하세요."
                        : "선택한 범위에 수정할 라벨이 없어 출력 파일을 만들지 않았습니다."
                      : replacementWarning
                        ? "위 작업 요약에서 이력번호별 남은 기간을 확인하세요."
                        : "전체 수정 내역은 다른 탭에서도 그대로 확인할 수 있습니다."}
                  </small>
                </span>
              </div>
            ) : (
              <InlineAlert tone="info">
                실행 시 이력번호 유형에 맞는 MeatWatch 또는 Mtrace 연결을 다시 확인합니다.
              </InlineAlert>
            )}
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
              <ReadinessStep
                detail={settings.outputDirectory || "설정에서 출력 폴더를 선택하세요"}
                kind="folder"
                label="출력 폴더"
                state={settings.outputDirectory ? pathState : "required"}
              />
            </ReadinessGroup>

            {result?.kind === "blocked" ? (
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
                        실수로 바뀐 경우, 원본 라벨 폴더의 같은 파일로 마지막 라벨 파일을 되돌린 뒤
                        다시 시도하세요.
                      </li>
                      <li>
                        의도한 상품명·디자인 변경이면, 승인된 라벨 전체를 새 원본 폴더로 준비하고
                        설정에서 그 폴더를 선택하세요.
                      </li>
                    </ol>
                  </div>
                )}
              </InlineAlert>
            ) : null}
          </div>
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
