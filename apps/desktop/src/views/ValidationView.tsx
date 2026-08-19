import type {
  DesktopConnection,
  DesktopSettings,
  DesktopValidationResult,
} from "../../electron/contracts.ts"
import { type ActionState, PrimaryActionButton } from "../components/ActionButton.tsx"
import {
  ExclusionLabelList,
  type ExclusionLabelListState,
} from "../components/ExclusionLabelList.tsx"
import { InlineAlert, ProgressSteps } from "../components/Feedback.tsx"
import { FileResultList } from "../components/FileResultList.tsx"
import { IndividualLabelPicker } from "../components/IndividualLabelPicker.tsx"
import { NoticeList } from "../components/NoticeList.tsx"
import { ReadinessGroup, ReadinessStep } from "../components/Readiness.tsx"
import { ConnectionBanner } from "../components/Status.tsx"
import { type ValidationMode, ValidationModeTabs } from "../components/ValidationModeTabs.tsx"

type ValidationViewProps = {
  readonly actionState: ActionState
  readonly connection: DesktopConnection
  readonly excludedLabelPaths: readonly string[]
  readonly individualLabelPath: string
  readonly labelList: ExclusionLabelListState
  readonly loadingSnapshot: boolean
  readonly mode: ValidationMode
  readonly onChooseIndividualLabel: () => void
  readonly onExcludedLabelToggle: (relativePath: string) => void
  readonly onLabelListReload: () => void
  readonly onModeChange: (mode: ValidationMode) => void
  readonly onRun: () => void
  readonly result: DesktopValidationResult | null
  readonly settings: DesktopSettings
}

function connectionMode(connection: DesktopConnection) {
  return connection.kind === "connected" ? "connected" : connection.reason
}

function isColdLabelPath(path: string): boolean {
  return path
    .normalize("NFKC")
    .split(/[\\/]/u)
    .some((segment) => segment === "냉장")
}

export function ValidationView({
  actionState,
  connection,
  excludedLabelPaths,
  individualLabelPath,
  labelList,
  loadingSnapshot,
  mode,
  onChooseIndividualLabel,
  onExcludedLabelToggle,
  onLabelListReload,
  onModeChange,
  onRun,
  result,
  settings,
}: ValidationViewProps) {
  const connected = connection.kind === "connected"
  const individualCold = mode === "individual" && isColdLabelPath(individualLabelPath)
  const coreReady =
    settings.archiveDirectory.trim() !== "" &&
    settings.labelFolder.trim() !== "" &&
    settings.outputDirectory.trim() !== ""
  const individualReady = mode === "bulk" || individualLabelPath.trim() !== ""
  const bulkWorkbookOptional =
    mode === "bulk" &&
    labelList.kind === "loaded" &&
    labelList.relativePaths
      .filter((relativePath) => !excludedLabelPaths.includes(relativePath))
      .every(isColdLabelPath)
  const workbookOptional = individualCold || bulkWorkbookOptional
  const standardSourcesReady = workbookOptional || settings.inventoryWorkbook.trim() !== ""
  const listReady = mode === "individual" || labelList.kind === "loaded"
  const validationRunning = actionState === "loading"
  const actionDisabled =
    loadingSnapshot || !coreReady || !individualReady || !standardSourcesReady || !listReady
  const completed = result?.kind === "completed" ? result : null
  const pathState = completed === null ? "selected" : "ready"

  return (
    <section className="product-page">
      <header className="page-heading product-heading">
        <p className="eyebrow">LABEL SAFETY</p>
        <h1>라벨 검증</h1>
        <p className="page-description">
          원본 라벨은 읽기만 하고, 선택한 범위의 날짜와 이력번호만 바꾼 새 파일을 만듭니다.
        </p>
      </header>

      <section className="work-summary" aria-labelledby="work-summary-title" role="status">
        <header>
          <h2 id="work-summary-title">이번 파일 작업 내역</h2>
          {completed === null ? (
            <p>
              {actionState === "loading"
                ? "라벨 파일을 확인하고 있습니다."
                : "아직 실행한 작업이 없습니다."}
            </p>
          ) : (
            <p>아래 요약을 확인하고, 맨 아래에서 수정·제외 파일의 상세 내역을 확인하세요.</p>
          )}
        </header>
        {completed ? (
          <ul>
            <li>수정 완료 {completed.modifiedFiles.length}</li>
            <li>수정 제외 {completed.failedFiles.length}</li>
            <li>날짜만 수정 {completed.dateOnlyLabels.length}</li>
            <li>아카이브 {completed.archivedCount}</li>
          </ul>
        ) : null}
      </section>

      <ValidationModeTabs disabled={validationRunning} mode={mode} onChange={onModeChange} />

      {mode === "individual" ? (
        <IndividualLabelPicker
          disabled={validationRunning}
          onChoose={onChooseIndividualLabel}
          path={individualLabelPath}
        />
      ) : (
        <ExclusionLabelList
          disabled={validationRunning}
          excludedRelativePaths={excludedLabelPaths}
          onReload={onLabelListReload}
          onToggle={onExcludedLabelToggle}
          state={labelList}
        />
      )}

      <div className="validation-layout">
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
              state={settings.archiveDirectory ? pathState : "required"}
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

          <div className="primary-action-block">
            <PrimaryActionButton disabled={actionDisabled} onClick={onRun} state={actionState} />
            <p className="action-guidance">
              {actionDisabled
                ? "라벨 폴더, 출력 폴더, 아카이브 폴더와 수정 범위에 필요한 항목을 준비하세요."
                : connected
                  ? mode === "individual"
                    ? "선택한 라벨 하나만 새 파일로 만듭니다."
                    : "폴더를 확인한 뒤 수정 가능한 라벨을 모두 새 파일로 만듭니다."
                  : "API 연결은 실행할 때 다시 확인합니다. 확인되지 않으면 원본을 바꾸지 않고 중단합니다."}
            </p>
          </div>

          {actionState === "loading" ? (
            <ProgressSteps
              steps={[
                { label: "원본 무결성 확인", state: "complete" },
                { label: "이력번호 조회", state: "current" },
                { label: "라벨 복제본 생성", state: "pending" },
              ]}
            />
          ) : null}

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

        <div className="notice-grid">
          <NoticeList
            emptyMessage="바꿔야 할 이력번호가 없습니다"
            items={completed?.replacementList ?? []}
            loading={actionState === "loading"}
            title="바꿔야 할 이력번호"
          />
        </div>
      </div>

      {completed ? (
        <FileResultList
          dateOnlyLabels={completed.dateOnlyLabels}
          failedFiles={completed.failedFiles}
          modifiedFiles={completed.modifiedFiles}
        />
      ) : null}
    </section>
  )
}
