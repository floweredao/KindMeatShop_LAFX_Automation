import { Columns2 } from "lucide-react"
import { isColdStorageLabelPath } from "../../../../src/label-processing-policy.ts"
import type {
  DesktopConnection,
  DesktopSettings,
  DesktopValidationResult,
} from "../../electron/contracts.ts"
import { type ActionState, PrimaryActionButton } from "../components/ActionButton.tsx"
import type { ExclusionLabelListState } from "../components/ExclusionLabelList.tsx"
import { InlineAlert } from "../components/Feedback.tsx"
import { FileResultList } from "../components/FileResultList.tsx"
import { IndividualLabelPicker } from "../components/IndividualLabelPicker.tsx"
import { NoticeList } from "../components/NoticeList.tsx"
import { ReadinessGroup, ReadinessStep } from "../components/Readiness.tsx"
import { ConnectionBanner } from "../components/Status.tsx"
import { type ValidationMode, ValidationModeTabs } from "../components/ValidationModeTabs.tsx"
import { formatDisplayPath } from "../display-path.ts"

type ValidationViewProps = {
  readonly actionState: ActionState
  readonly connection: DesktopConnection
  readonly excludedLabelCount: number
  readonly excludedLabelPaths: readonly string[]
  readonly individualLabelPath: string
  readonly labelList: ExclusionLabelListState
  readonly mode: ValidationMode
  readonly onChooseIndividualLabel: () => void
  readonly onModeChange: (mode: ValidationMode) => void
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
  onModeChange,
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
  const actionDisabled = !coreReady || !individualReady || !standardSourcesReady || !listReady
  const completed = result?.kind === "completed" ? result : null
  const blocked = result?.kind === "blocked"
  const fullyModifiedCount =
    completed === null ? 0 : completed.modifiedFiles.length - completed.dateOnlyLabels.length
  const outputFoldersReady = (completed?.outputPath?.trim().length ?? 0) > 0
  const pathState = completed === null ? "selected" : "ready"

  return (
    <section className="product-page">
      <header className="page-heading product-heading">
        <p className="eyebrow">LABEL SAFETY</p>
        <h1 tabIndex={-1}>라벨 검증</h1>
        <p className="page-description">
          원본 라벨은 읽기만 하고, 선택한 범위의 날짜와 이력번호만 바꾼 새 파일을 만듭니다.
        </p>
      </header>
      <p className="sr-only" role="status" aria-atomic="true">
        {actionState === "success"
          ? "라벨 검증과 수정이 완료되었습니다."
          : actionState === "error"
            ? "라벨 검증을 완료하지 못했습니다."
            : actionState === "loading"
              ? "라벨 검증을 시작했습니다."
              : ""}
      </p>

      <section className="validation-workbench" aria-labelledby="validation-workbench-title">
        <header className="validation-workbench-header">
          <h2 id="validation-workbench-title">수정 범위와 준비 상태</h2>
        </header>

        <ValidationModeTabs disabled={validationRunning} mode={mode} onChange={onModeChange} />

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
          <PrimaryActionButton disabled={actionDisabled} onClick={onRun} state={actionState} />
          <p className="action-guidance">
            {actionDisabled
              ? archiveReady
                ? "설정에서 필수 폴더와 수정 범위에 필요한 항목을 준비하세요."
                : "설정에서 아카이브 폴더를 선택하세요."
              : connected
                ? mode === "individual"
                  ? "선택한 라벨 하나만 새 파일로 만듭니다."
                  : "폴더를 확인한 뒤 수정 가능한 라벨을 모두 새 파일로 만듭니다."
                : "API 연결은 실행할 때 다시 확인합니다. 확인되지 않으면 원본을 바꾸지 않고 중단합니다."}
          </p>
        </div>

        <div className="validation-command">
          {connected ? (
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
            <ReadinessStep
              detail={settings.archiveDirectory || "설정에서 아카이브 폴더를 선택하세요"}
              kind="folder"
              label="아카이브 폴더"
              state={archiveReady ? pathState : "required"}
            />
            <ReadinessStep
              detail={
                connected
                  ? "라벨에 적힌 이력번호를 승인된 API로 확인합니다"
                  : "실행할 때 API 연결과 이력번호를 다시 확인합니다"
              }
              kind="api"
              label="MeatWatch API"
              state={connected ? "ready" : "invalid"}
            />
          </ReadinessGroup>

          {result?.kind === "blocked" ? (
            <InlineAlert tone="error">{result.message}</InlineAlert>
          ) : null}
          {completed && completed.dateOnlyLabels.length > 0 ? (
            <InlineAlert tone="info">
              이력번호를 바꾸지 않고 날짜만 수정한 라벨 {completed.dateOnlyLabels.length}개가
              있습니다.
            </InlineAlert>
          ) : null}
        </div>
      </section>

      <section className="work-summary" aria-labelledby="work-summary-title">
        <header className="work-summary-header">
          <div>
            <h2 id="work-summary-title">이번 작업 요약</h2>
            {completed === null ? (
              <p>
                {actionState === "loading"
                  ? "라벨 파일을 확인하고 있습니다."
                  : blocked
                    ? "작업이 중단되었습니다. 안내를 확인한 뒤 다시 실행하세요."
                    : "아직 실행한 작업이 없습니다."}
              </p>
            ) : (
              <p>아래 요약과 파일별 상세 내역에서 결과를 확인하세요.</p>
            )}
          </div>
          <div className="split-folder-action">
            {completed ? (
              <button className="secondary-button" onClick={onStartNewRun} type="button">
                새 검증 시작
              </button>
            ) : null}
            <button
              className="secondary-button split-folder-button"
              disabled={!outputFoldersReady || validationRunning || splitFoldersOpening}
              onClick={onOpenSplitLabelFolders}
              type="button"
            >
              <Columns2 aria-hidden="true" />
              {splitFoldersOpening ? "폴더 여는 중" : "소고기·돼지고기 폴더 나란히 열기"}
            </button>
          </div>
        </header>
        {completed ? (
          <>
            <ul>
              <li>이력번호·날짜 수정 {fullyModifiedCount}</li>
              <li>날짜만 수정 {completed.dateOnlyLabels.length}</li>
              <li>수정 제외 {completed.failedFiles.length}</li>
            </ul>
            <p className="result-output-path">
              <strong>생성 폴더</strong>
              {completed.outputPath === null
                ? "생성된 파일이 없어 출력 폴더를 만들지 않았습니다."
                : formatDisplayPath(completed.outputPath)}
            </p>
          </>
        ) : null}
        {splitFolderFeedback ? (
          <InlineAlert tone={splitFolderFeedback.tone}>{splitFolderFeedback.message}</InlineAlert>
        ) : null}
      </section>

      <div className="notice-grid">
        <NoticeList
          emptyMessage="바꿔야 할 이력번호가 없습니다"
          items={completed?.replacementList ?? []}
          loading={actionState === "loading"}
          title="바꿔야 할 이력번호"
        />
      </div>

      <FileResultList
        dateOnlyLabels={completed?.dateOnlyLabels ?? []}
        failedFiles={completed?.failedFiles ?? []}
        modifiedFiles={completed?.modifiedFiles ?? []}
      />
    </section>
  )
}
