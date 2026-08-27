import { CircleCheck, Columns2 } from "lucide-react"
import { isColdStorageLabelPath } from "../../../../src/label-processing-policy.ts"
import type {
  DesktopConnection,
  DesktopSettings,
  DesktopValidationResult,
} from "../../electron/contracts.ts"
import { type ActionState, PrimaryActionButton } from "../components/ActionButton.tsx"
import { CompletedResults } from "../components/CompletedResults.tsx"
import type { ExclusionLabelListState } from "../components/ExclusionLabelList.tsx"
import { InlineAlert } from "../components/Feedback.tsx"
import { IndividualLabelPicker } from "../components/IndividualLabelPicker.tsx"
import { ReadinessGroup, ReadinessStep } from "../components/Readiness.tsx"
import { ConnectionBanner } from "../components/Status.tsx"
import type { ValidationMode } from "../components/ValidationModeTabs.tsx"

type ValidationViewProps = {
  readonly actionState: ActionState
  readonly connection: DesktopConnection
  readonly excludedLabelCount: number
  readonly excludedLabelPaths: readonly string[]
  readonly individualLabelPath: string
  readonly labelList: ExclusionLabelListState
  readonly mode: ValidationMode
  readonly onChooseIndividualLabel: () => void
  readonly onOpenSplitLabelFolders: () => void
  readonly onRun: () => void
  readonly onStartNewRun: () => void
  readonly result: DesktopValidationResult | null
  readonly settings: DesktopSettings
  readonly splitFolderFeedback: {
    readonly message: string
    readonly tone: "error" | "success"
  } | null
  readonly splitFoldersOpening: boolean
}

function connectionMode(connection: DesktopConnection) {
  return connection.kind === "blocked" ? connection.reason : connection.kind
}

export function ValidationView({
  actionState,
  connection,
  excludedLabelCount,
  excludedLabelPaths,
  individualLabelPath,
  labelList,
  mode,
  onChooseIndividualLabel,
  onOpenSplitLabelFolders,
  onRun,
  onStartNewRun,
  result,
  settings,
  splitFolderFeedback,
  splitFoldersOpening,
}: ValidationViewProps) {
  const connected = connection.kind === "connected"
  const archiveReady = settings.archiveDirectory.trim() !== ""
  const individualCold =
    mode === "individual" && isColdStorageLabelPath(settings.labelFolder, individualLabelPath)
  const coreReady =
    archiveReady && settings.labelFolder.trim() !== "" && settings.outputDirectory.trim() !== ""
  const individualReady = mode === "bulk" || individualLabelPath.trim() !== ""
  const bulkWorkbookOptional =
    mode === "bulk" &&
    labelList.kind === "loaded" &&
    labelList.relativePaths
      .filter((relativePath) => !excludedLabelPaths.includes(relativePath))
      .every((relativePath) => isColdStorageLabelPath(settings.labelFolder, relativePath))
  const workbookOptional = individualCold || bulkWorkbookOptional
  const standardSourcesReady = workbookOptional || settings.inventoryWorkbook.trim() !== ""
  const listReady = mode === "individual" || labelList.kind === "loaded"
  const validationRunning = actionState === "loading"
  const completed = result?.kind === "completed" ? result : null
  const actionDisabled =
    completed !== null || !coreReady || !individualReady || !standardSourcesReady || !listReady
  const pathState = completed === null ? "selected" : "ready"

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
          <header className="validation-workbench-header">
            <h2 id="validation-workbench-title">수정 범위와 준비 상태</h2>
          </header>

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
              <div aria-label="수정 완료" className="completion-summary" role="status">
                <CircleCheck aria-hidden="true" />
                <span>
                  <strong>수정 완료</strong>
                  <small>선택한 라벨의 수정 결과를 만들었습니다.</small>
                </span>
              </div>
            ) : (
              <PrimaryActionButton disabled={actionDisabled} onClick={onRun} state={actionState} />
            )}
            <p className="action-guidance">
              {completed
                ? "결과를 확인한 뒤 새 검증 시작을 누르면 다음 작업을 준비할 수 있습니다."
                : actionDisabled
                  ? archiveReady
                    ? "설정에서 필수 폴더와 수정 범위에 필요한 항목을 준비하세요."
                    : "설정에서 아카이브 폴더를 선택하세요."
                  : connected
                    ? mode === "individual"
                      ? "선택한 라벨 하나만 새 파일로 만듭니다."
                      : "준비가 끝났습니다. 버튼을 눌러 수정을 시작하세요."
                    : "API 연결은 실행할 때 다시 확인합니다. 확인되지 않으면 원본을 바꾸지 않고 중단합니다."}
            </p>
          </div>

          <div className="validation-command">
            {completed ? null : connected ? (
              <ConnectionBanner mode={connectionMode(connection)} />
            ) : (
              <InlineAlert tone="info">
                날짜만 수정하는 라벨도 라벨에 적힌 이력번호를 MeatWatch에서 확인합니다.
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
                  workbookOptional
                    ? "냉장 라벨은 XLSX를 사용하지 않습니다"
                    : settings.inventoryWorkbook || "냉장 외 라벨은 XLSX가 필요합니다"
                }
                kind="workbook"
                label="이력번호 XLSX"
                state={workbookOptional || settings.inventoryWorkbook ? pathState : "required"}
              />
              <ReadinessStep
                detail={settings.outputDirectory || "설정에서 출력 폴더를 선택하세요"}
                kind="folder"
                label="출력 폴더"
                state={settings.outputDirectory ? pathState : "required"}
              />
            </ReadinessGroup>

            {result?.kind === "blocked" ? (
              <InlineAlert tone="error">{result.message}</InlineAlert>
            ) : null}
          </div>

          <div className="validation-results">
            {completed ? (
              <>
                <CompletedResults result={completed} />
                <fieldset className="validation-result-actions">
                  <legend className="sr-only">수정 완료 후 작업</legend>
                  <button className="secondary-button" onClick={onStartNewRun} type="button">
                    새 검증 시작
                  </button>
                  <button
                    className="secondary-button split-folder-button"
                    disabled={
                      (completed.outputPath?.trim().length ?? 0) === 0 || splitFoldersOpening
                    }
                    onClick={onOpenSplitLabelFolders}
                    type="button"
                  >
                    <Columns2 aria-hidden="true" />
                    {splitFoldersOpening ? "폴더 여는 중" : "소고기·돼지고기 폴더 나란히 열기"}
                  </button>
                  {splitFolderFeedback ? (
                    <InlineAlert tone={splitFolderFeedback.tone}>
                      {splitFolderFeedback.message}
                    </InlineAlert>
                  ) : null}
                </fieldset>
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
        </section>
      </div>
    </section>
  )
}
