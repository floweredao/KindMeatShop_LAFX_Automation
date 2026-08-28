import type {
  DesktopConnection,
  DesktopSettings,
  DesktopSourceConnection,
} from "../../electron/contracts.ts"
import {
  ExclusionLabelList,
  type ExclusionLabelListState,
} from "../components/ExclusionLabelList.tsx"
import { InlineAlert } from "../components/Feedback.tsx"
import { FileSettingField } from "../components/FileSettingField.tsx"
import { ConnectionBanner } from "../components/Status.tsx"

type PathSettingKey = "archiveDirectory" | "inventoryWorkbook" | "labelFolder" | "outputDirectory"

type SettingsViewProps = {
  readonly connection: DesktopConnection
  readonly excludedLabelPaths: readonly string[]
  readonly feedback: { readonly message: string; readonly tone: "error" | "success" } | null
  readonly labelList: ExclusionLabelListState
  readonly mtraceConnection: DesktopSourceConnection | { readonly kind: "unchecked" }
  readonly onApiCredentialChange: (
    key: "meatWatchSystemId" | "mtraceServiceKey",
    value: string,
  ) => void
  readonly onChoose: (key: PathSettingKey) => void
  readonly onChooseExcludedLabels: () => void
  readonly onExcludedLabelRemove: (relativePath: string) => void
  readonly onRefreshConnection: () => void
  readonly onSave: () => void
  readonly onOpenAtLoginChange: (value: boolean) => void
  readonly savedSettings: DesktopSettings
  readonly saving: boolean
  readonly settings: DesktopSettings
}

function connectionMode(connection: DesktopConnection) {
  return connection.kind === "blocked" ? connection.reason : connection.kind
}

function fieldState(value: string, savedValue: string) {
  if (!value) {
    return "empty" as const
  }
  return value === savedValue ? ("selected" as const) : ("changed" as const)
}

function mtraceConnectionMessage(
  connection: DesktopSourceConnection | { readonly kind: "unchecked" },
): string {
  if (connection.kind === "ready") return "Mtrace API 연결됨"
  if (connection.kind === "configured") return "Mtrace 인증키 설정됨 · 실제 조회 전 미확인"
  if (connection.kind === "unchecked") return "Mtrace 연결 확인 전"
  switch (connection.reason) {
    case "unconfigured":
      return "Mtrace 인증키가 필요합니다"
    case "approval_pending":
      return "Mtrace 인증키 승인 상태를 확인하세요"
    case "timeout":
    case "network_failure":
      return "Mtrace API에 연결하지 못했습니다"
    case "contract_unverified":
    case "malformed_response":
      return "Mtrace API 응답을 확인할 수 없습니다"
  }
}

export function SettingsView({
  connection,
  excludedLabelPaths,
  feedback,
  labelList,
  mtraceConnection,
  onApiCredentialChange,
  onChoose,
  onChooseExcludedLabels,
  onExcludedLabelRemove,
  onRefreshConnection,
  onSave,
  onOpenAtLoginChange,
  savedSettings,
  saving,
  settings,
}: SettingsViewProps) {
  const dirty = JSON.stringify(settings) !== JSON.stringify(savedSettings)
  const complete =
    settings.archiveDirectory.trim().length > 0 &&
    settings.labelFolder.trim().length > 0 &&
    settings.outputDirectory.trim().length > 0

  return (
    <section className="product-page">
      <header className="page-heading product-heading">
        <p className="eyebrow">SETTINGS</p>
        <h1 tabIndex={-1}>설정</h1>
        <p className="page-description">
          매장에서 사용하는 원본 위치와 검증 데이터 출력 위치를 한 번만 지정합니다.
        </p>
      </header>

      <div className="settings-layout">
        <section className="settings-panel" aria-labelledby="paths-heading">
          <header>
            <h2 id="paths-heading">파일 위치</h2>
            <p>선택한 원본 XLSX와 LAFX는 덮어쓰거나 삭제하지 않습니다.</p>
          </header>
          <div className="settings-fields">
            <FileSettingField
              disabled={saving}
              fieldId="inventory-workbook"
              kind="workbook"
              label="이력번호 XLSX"
              onChoose={() => onChoose("inventoryWorkbook")}
              path={settings.inventoryWorkbook}
              state={fieldState(settings.inventoryWorkbook, savedSettings.inventoryWorkbook)}
            />
            <FileSettingField
              disabled={saving}
              fieldId="label-folder"
              kind="folder"
              label="라벨 폴더"
              onChoose={() => onChoose("labelFolder")}
              path={settings.labelFolder}
              required
              state={fieldState(settings.labelFolder, savedSettings.labelFolder)}
            />
            <FileSettingField
              disabled={saving}
              fieldId="output-directory"
              hint="수정한 새 라벨 파일을 만드는 위치입니다."
              kind="folder"
              label="출력 폴더"
              onChoose={() => onChoose("outputDirectory")}
              path={settings.outputDirectory}
              required
              state={fieldState(settings.outputDirectory, savedSettings.outputDirectory)}
            />
            <FileSettingField
              disabled={saving}
              fieldId="archive-directory"
              hint="이전 작업 폴더를 이 위치로 옮겨 보관합니다."
              kind="folder"
              label="아카이브 폴더"
              onChoose={() => onChoose("archiveDirectory")}
              path={settings.archiveDirectory}
              required
              state={fieldState(settings.archiveDirectory, savedSettings.archiveDirectory)}
            />
          </div>
          <div className="settings-subsection">
            <h3>앱 실행</h3>
            <p>Windows 로그인 후 앱을 자동으로 열지 선택합니다.</p>
          </div>
          <div className="startup-setting">
            <input
              aria-describedby="open-at-login-hint"
              checked={settings.openAtLogin}
              disabled={saving}
              id="open-at-login"
              onChange={(event) => onOpenAtLoginChange(event.target.checked)}
              type="checkbox"
            />
            <span>
              <label htmlFor="open-at-login">Windows 시작 시 자동 실행</label>
              <small id="open-at-login-hint">
                Windows 설치본에서 로그인 후 이 앱을 자동으로 엽니다.
              </small>
            </span>
          </div>
        </section>

        <section className="settings-panel connection-panel" aria-labelledby="connection-heading">
          <header>
            <h2 id="connection-heading">이력 조회 설정</h2>
            <p>수입 이력과 국내·묶음번호 조회 상태를 각각 확인합니다.</p>
          </header>
          <h3>MeatWatch (수입 이력)</h3>
          <div
            className="system-id-field"
            data-state={fieldState(settings.meatWatchSystemId, savedSettings.meatWatchSystemId)}
          >
            <label htmlFor="meatwatch-system-id">MeatWatch 시스템 ID</label>
            <input
              autoComplete="off"
              disabled={saving}
              id="meatwatch-system-id"
              maxLength={11}
              onChange={(event) => onApiCredentialChange("meatWatchSystemId", event.target.value)}
              placeholder="오픈서비스 시스템 ID"
              spellCheck={false}
              type="password"
              value={settings.meatWatchSystemId}
            />
            <small>
              MeatWatch 오픈서비스 신청 화면에서 등록한{" "}
              <span className="semantic-nowrap">시스템 ID</span>를 입력하세요.
            </small>
          </div>
          <ConnectionBanner mode={connectionMode(connection)} />
          <button
            aria-busy={connection.kind === "checking"}
            className="secondary-button"
            disabled={saving || connection.kind === "checking"}
            onClick={onRefreshConnection}
            type="button"
          >
            {connection.kind === "checking" ? "API 확인 중" : "API 연결 확인"}
          </button>
          <h3>Mtrace (국내 이력)</h3>
          <div
            className="system-id-field"
            data-state={fieldState(
              settings.mtraceServiceKey ?? "",
              savedSettings.mtraceServiceKey ?? "",
            )}
          >
            <label htmlFor="mtrace-service-key">Mtrace 공공데이터 인증키</label>
            <input
              autoComplete="off"
              disabled={saving}
              id="mtrace-service-key"
              maxLength={100}
              onChange={(event) => onApiCredentialChange("mtraceServiceKey", event.target.value)}
              placeholder="공공데이터포털 일반 인증키"
              spellCheck={false}
              type="password"
              value={settings.mtraceServiceKey ?? ""}
            />
            <small>
              공공데이터포털 축산물통합이력정보 활용신청 후 받은 일반 인증키를 입력하세요.
            </small>
          </div>
          <div
            className="connection-banner"
            data-mode={
              mtraceConnection.kind === "ready"
                ? "connected"
                : mtraceConnection.kind === "unavailable"
                  ? mtraceConnection.reason
                  : "checking"
            }
            role="status"
          >
            {mtraceConnectionMessage(mtraceConnection)}
          </div>
        </section>
      </div>

      <ExclusionLabelList
        disabled={saving}
        excludedRelativePaths={excludedLabelPaths}
        onChoose={onChooseExcludedLabels}
        onRemove={onExcludedLabelRemove}
        state={labelList}
      />

      <footer className="settings-footer">
        <div className="settings-actions">
          <button
            className="product-primary-button"
            type="button"
            disabled={!dirty || !complete || saving}
            onClick={onSave}
          >
            {saving ? "저장 중입니다" : "설정 저장"}
          </button>
          {!complete ? (
            <small>라벨 폴더, 출력 폴더와 아카이브 폴더는 반드시 선택해야 합니다.</small>
          ) : null}
          {complete ? (
            <small>
              검증할 번호에 따라 필요한 MeatWatch 또는 Mtrace를 실행 시 다시 확인합니다.
            </small>
          ) : null}
        </div>
        {feedback ? <InlineAlert tone={feedback.tone}>{feedback.message}</InlineAlert> : null}
      </footer>
    </section>
  )
}
