import { Check, CircleX, LoaderCircle, Power, RefreshCw, Save } from "lucide-react"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import type {
  DesktopConnection,
  DesktopSettings,
  DesktopSourceReadinessState,
} from "../../electron/contracts.ts"
import {
  ExclusionLabelList,
  type ExclusionLabelListState,
} from "../components/ExclusionLabelList.tsx"
import { FileSettingField } from "../components/FileSettingField.tsx"
import { ConnectionBanner, type ConnectionBannerMode, StatusBadge } from "../components/Status.tsx"

type PathSettingKey = "archiveDirectory" | "inventoryWorkbook" | "labelFolder" | "outputDirectory"

type SettingsViewProps = {
  readonly backupPanel?: ReactNode
  readonly templatePanel?: ReactNode
  readonly workspacePanel?: ReactNode
  readonly connection: DesktopConnection
  readonly excludedLabelPaths: readonly string[]
  readonly feedback: { readonly message: string; readonly tone: "error" | "success" } | null
  readonly labelList: ExclusionLabelListState
  readonly mtraceConnection: DesktopSourceReadinessState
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

type IndexEntry = { readonly id: string; readonly label: string }

const CURRENT_SECTION_OFFSET_PX = 96

function connectionMode(connection: DesktopConnection) {
  return connection.kind === "blocked" ? connection.reason : connection.kind
}

function fieldState(value: string, savedValue: string) {
  if (!value) {
    return "empty" as const
  }
  return value === savedValue ? ("selected" as const) : ("changed" as const)
}

function mtraceConnectionMode(connection: DesktopSourceReadinessState): ConnectionBannerMode {
  return connection.kind === "ready"
    ? "connected"
    : connection.kind === "checking"
      ? "checking"
      : connection.kind === "unavailable"
        ? connection.reason
        : "unchecked"
}

function useCurrentSection(sectionIds: readonly string[]) {
  const key = sectionIds.join(" ")
  const [current, setCurrent] = useState(sectionIds[0])
  const chosen = useRef<string | null>(null)

  useEffect(() => {
    const scroller = document.getElementById("main-content")
    if (scroller === null) return undefined
    const ids = key.split(" ")
    const update = () => {
      const maxScroll = scroller.scrollHeight - scroller.clientHeight
      const atEnd = scroller.scrollTop > 0 && scroller.scrollTop >= maxScroll - 1
      // Sections near the end never reach the top edge, so during the last screen of scrolling the
      // edge moves down to the bottom of the view and each short section becomes current in turn.
      const tail = Math.min(maxScroll, scroller.clientHeight)
      const progress =
        tail > 0 ? Math.min(1, Math.max(0, (scroller.scrollTop - (maxScroll - tail)) / tail)) : 0
      const scrollerTop = scroller.getBoundingClientRect().top
      const edge =
        scrollerTop +
        CURRENT_SECTION_OFFSET_PX +
        progress * Math.max(0, scroller.clientHeight - CURRENT_SECTION_OFFSET_PX - 1)
      let next = ids[0]
      for (const id of ids) {
        const target = document.getElementById(id)
        if (target === null || target.getClientRects().length === 0) continue
        if (target.getBoundingClientRect().top <= edge) next = id
      }
      // A short section picked from the index stays current when the page cannot scroll further.
      if (!atEnd) chosen.current = null
      else if (chosen.current !== null && ids.includes(chosen.current)) next = chosen.current
      setCurrent(next)
    }
    update()
    scroller.addEventListener("scroll", update, { passive: true })
    return () => scroller.removeEventListener("scroll", update)
  }, [key])

  const choose = useCallback((id: string) => {
    chosen.current = id
    setCurrent(id)
  }, [])

  return [current, choose] as const
}

export function SettingsView({
  backupPanel,
  templatePanel,
  connection,
  workspacePanel,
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
  const complete = settings.labelFolder.trim().length > 0
  const labelFolderSaved = savedSettings.labelFolder.trim() !== ""
  const checking = connection.kind === "checking"
  const meatWatchState = fieldState(settings.meatWatchSystemId, savedSettings.meatWatchSystemId)
  const mtraceState = fieldState(
    settings.mtraceServiceKey ?? "",
    savedSettings.mtraceServiceKey ?? "",
  )
  const indexEntries: readonly IndexEntry[] = [
    { id: "paths-heading", label: "파일 위치" },
    { id: "startup-heading", label: "앱 실행" },
    { id: "connection-heading", label: "이력 조회 설정" },
    ...(workspacePanel && labelFolderSaved
      ? [{ id: "settings-workspace-section", label: "엑셀 상품 연결" }]
      : []),
    ...(templatePanel && labelFolderSaved
      ? [{ id: "settings-template-section", label: "새 라벨·디자인 등록" }]
      : []),
    ...(backupPanel && labelFolderSaved
      ? [{ id: "settings-backup-section", label: "자동 백업" }]
      : []),
    { id: "exclusion-label-title", label: "예외 파일 등록" },
  ]
  const [currentSection, chooseSection] = useCurrentSection(indexEntries.map((entry) => entry.id))

  return (
    <>
      <section className="product-page settings-page">
        <header className="page-heading product-heading">
          <h1 tabIndex={-1}>설정</h1>
          <p className="page-description">
            매장에서 사용하는 라벨 폴더를 한 번 지정합니다. 수정과 인쇄에 같은 폴더를 사용합니다.
          </p>
        </header>

        <div className="settings-layout">
          <nav className="settings-index" aria-label="설정 목차">
            <ol>
              {indexEntries.map((entry) => (
                <li key={entry.id}>
                  <a
                    aria-current={currentSection === entry.id ? "true" : undefined}
                    href={`#${entry.id}`}
                    onClick={() => chooseSection(entry.id)}
                  >
                    {entry.label}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          <div className="settings-content">
            <section className="settings-section" aria-labelledby="paths-heading">
              <header className="settings-section-header">
                <h2 id="paths-heading">파일 위치</h2>
                <p>라벨은 자동 백업 후 같은 파일에 반영합니다. XLSX는 읽기만 합니다.</p>
              </header>
              <div className="settings-panel settings-fields">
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
                  hint="검증된 라벨을 자동 백업한 뒤 이 폴더의 같은 파일에 반영합니다."
                  kind="folder"
                  label="라벨 폴더"
                  onChoose={() => onChoose("labelFolder")}
                  path={settings.labelFolder}
                  required
                  state={fieldState(settings.labelFolder, savedSettings.labelFolder)}
                />
              </div>
            </section>

            <section className="settings-section" aria-labelledby="startup-heading">
              <header className="settings-section-header">
                <h2 id="startup-heading">앱 실행</h2>
                <p>Windows 로그인 후 앱을 자동으로 열지 선택합니다.</p>
              </header>
              <div className="settings-panel">
                <div className="settings-row startup-setting">
                  <Power aria-hidden="true" className="settings-row-icon" />
                  <span className="settings-row-text">
                    <label htmlFor="open-at-login">Windows 시작 시 자동 실행</label>
                    <small id="open-at-login-hint">
                      Windows 설치본에서 로그인 후 이 앱을 자동으로 엽니다.
                    </small>
                  </span>
                  <input
                    aria-describedby="open-at-login-hint"
                    checked={settings.openAtLogin}
                    disabled={saving}
                    id="open-at-login"
                    onChange={(event) => onOpenAtLoginChange(event.target.checked)}
                    type="checkbox"
                  />
                </div>
              </div>
            </section>

            <section
              className="settings-section connection-panel"
              aria-labelledby="connection-heading"
            >
              <header className="settings-section-header">
                <h2 id="connection-heading">이력 조회 설정</h2>
                <p>
                  수입 이력과 국내·묶음번호 조회 상태를 각각 확인합니다. 검증할 번호에 따라 필요한
                  MeatWatch 또는 Mtrace를 실행 시 다시 확인합니다.
                </p>
              </header>
              <div className="settings-panel">
                <div className="provider-grid">
                  <div className="provider-block" data-source="meatwatch">
                    <h3>MeatWatch (수입 이력)</h3>
                    <div className="system-id-field" data-state={meatWatchState}>
                      <span className="system-id-label">
                        <label htmlFor="meatwatch-system-id">MeatWatch 시스템 ID</label>
                        {meatWatchState === "changed" ? (
                          <StatusBadge tone="warning">저장 전</StatusBadge>
                        ) : null}
                      </span>
                      <input
                        aria-describedby="meatwatch-system-id-hint"
                        autoComplete="off"
                        disabled={saving}
                        id="meatwatch-system-id"
                        maxLength={11}
                        onChange={(event) =>
                          onApiCredentialChange("meatWatchSystemId", event.target.value)
                        }
                        placeholder="오픈서비스 시스템 ID"
                        spellCheck={false}
                        type="password"
                        value={settings.meatWatchSystemId}
                      />
                      <small id="meatwatch-system-id-hint">
                        MeatWatch 오픈서비스 신청 화면에서 등록한{" "}
                        <span className="semantic-nowrap">시스템 ID</span>를 입력하세요.
                      </small>
                    </div>
                    <ConnectionBanner mode={connectionMode(connection)} source="meatwatch_import" />
                  </div>
                  <div className="provider-block" data-source="mtrace">
                    <h3>Mtrace (국내 이력)</h3>
                    <div className="system-id-field" data-state={mtraceState}>
                      <span className="system-id-label">
                        <label htmlFor="mtrace-service-key">Mtrace OpenAPI 인증키</label>
                        {mtraceState === "changed" ? (
                          <StatusBadge tone="warning">저장 전</StatusBadge>
                        ) : null}
                      </span>
                      <input
                        aria-describedby="mtrace-service-key-hint"
                        autoComplete="off"
                        data-credential-contract="data-go-kr:15058923"
                        disabled={saving}
                        id="mtrace-service-key"
                        maxLength={300}
                        onChange={(event) =>
                          onApiCredentialChange("mtraceServiceKey", event.target.value)
                        }
                        placeholder="공공데이터포털 일반 인증키"
                        type="password"
                        value={settings.mtraceServiceKey ?? ""}
                      />
                      <small id="mtrace-service-key-hint">
                        공공데이터포털 축산물통합이력정보 일반 인증키를 넣으세요.{" "}
                        <span className="semantic-nowrap">Mtrace API-KEY</span>는 사용할 수
                        {"\u00a0"}
                        없습니다.
                      </small>
                    </div>
                    <ConnectionBanner
                      mode={mtraceConnectionMode(mtraceConnection)}
                      source="mtrace_domestic"
                    />
                  </div>
                </div>
                <div className="connection-actions">
                  <button
                    aria-busy={checking}
                    className="secondary-button"
                    disabled={saving || checking}
                    onClick={onRefreshConnection}
                    type="button"
                  >
                    {checking ? (
                      <LoaderCircle aria-hidden="true" className="spin" />
                    ) : (
                      <RefreshCw aria-hidden="true" />
                    )}
                    {checking ? "이력 조회 확인 중" : "이력 조회 연결 확인"}
                  </button>
                </div>
              </div>
            </section>

            {workspacePanel ? <div id="settings-workspace-section">{workspacePanel}</div> : null}
            {templatePanel ? <div id="settings-template-section">{templatePanel}</div> : null}
            {backupPanel ? <div id="settings-backup-section">{backupPanel}</div> : null}
            <ExclusionLabelList
              disabled={saving || settings.labelFolder !== savedSettings.labelFolder}
              excludedRelativePaths={excludedLabelPaths}
              onChoose={onChooseExcludedLabels}
              onRemove={onExcludedLabelRemove}
              state={labelList}
            />
          </div>
        </div>
      </section>

      <footer className="settings-footer">
        <div className="settings-footer-inner">
          <div className="settings-footer-content">
            <div className="settings-actions">
              <button
                aria-busy={saving}
                className="product-primary-button"
                type="button"
                disabled={!dirty || !complete || saving}
                onClick={onSave}
              >
                {saving ? (
                  <LoaderCircle aria-hidden="true" className="spin" />
                ) : (
                  <Save aria-hidden="true" />
                )}
                {saving ? "저장 중입니다" : "설정 저장"}
              </button>
              {!complete ? (
                <small>사용할 라벨 폴더를 선택하세요. 백업 위치는 프로그램이 관리합니다.</small>
              ) : null}
              {feedback ? (
                <p
                  className="settings-save-status"
                  data-tone={feedback.tone}
                  role={feedback.tone === "error" ? "alert" : "status"}
                >
                  {feedback.tone === "error" ? (
                    <CircleX aria-hidden="true" />
                  ) : (
                    <Check aria-hidden="true" />
                  )}
                  {feedback.message}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </footer>
    </>
  )
}
