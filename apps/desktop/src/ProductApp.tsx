import { useCallback, useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import type { DesktopSettings, DesktopSnapshot, KindMeatDesktopApi } from "../electron/contracts.ts"
import { AppShell, type AppView } from "./components/AppShell.tsx"
import {
  browserDesktopApi,
  browserSnapshot,
  emptySettings,
  noticeScenarioApi,
  noticeScenarioResult,
} from "./product-scenarios.ts"
import { useValidationWorkflow } from "./use-validation-workflow.ts"
import { SettingsView } from "./views/SettingsView.tsx"
import { ValidationView } from "./views/ValidationView.tsx"

type ProductAppProps = { readonly scenario?: "notices" }
type PathSettingKey = "archiveDirectory" | "inventoryWorkbook" | "labelFolder" | "outputDirectory"
type SettingsUiState = {
  readonly draftSettings: DesktopSettings
  readonly loadingSnapshot: boolean
  readonly saving: boolean
  readonly settingsFeedback: {
    readonly message: string
    readonly tone: "error" | "success"
  } | null
  readonly snapshot: DesktopSnapshot
}

function connectedDesktopApi(): KindMeatDesktopApi | undefined {
  return Reflect.get(window, "kindMeatDesktop") as KindMeatDesktopApi | undefined
}

export function ProductApp({ scenario }: ProductAppProps) {
  const connectionCheckingRef = useRef(false)
  const connectionRequestIdRef = useRef(0)
  const splitFoldersOpeningRef = useRef(false)
  const [splitFoldersOpening, setSplitFoldersOpening] = useState(false)
  const [splitFolderFeedback, setSplitFolderFeedback] = useState<{
    readonly message: string
    readonly tone: "error" | "success"
  } | null>(null)
  const [view, setView] = useState<AppView>("bulk")
  const [settingsUi, setSettingsUi] = useState<SettingsUiState>({
    draftSettings: emptySettings,
    loadingSnapshot: true,
    saving: false,
    settingsFeedback: null,
    snapshot: browserSnapshot,
  })
  const { draftSettings, saving, settingsFeedback, snapshot } = settingsUi
  const api =
    connectedDesktopApi() ?? (scenario === "notices" ? noticeScenarioApi : browserDesktopApi)
  const {
    actionState,
    changeValidationMode,
    chooseIndividualLabel,
    excludedLabelPaths,
    individualLabelPath,
    labelList,
    resetValidation,
    result,
    runValidation,
    selectExcludedLabels,
    setValidationFailure,
    removeExcludedLabel,
    validationRunning,
  } = useValidationWorkflow({
    api,
    initialResult: scenario === "notices" ? noticeScenarioResult : null,
    snapshot,
  })
  const shellStatus =
    snapshot.settings.archiveDirectory.trim() !== "" &&
    snapshot.settings.labelFolder.trim() !== "" &&
    snapshot.settings.outputDirectory.trim() !== ""
      ? snapshot.connection.kind === "connected"
        ? "connected"
        : "api_required"
      : "settings_required"

  useEffect(() => {
    if (result === null) {
      setSplitFolderFeedback(null)
    }
  }, [result])

  const checkConnection = useCallback(
    async (meatWatchSystemId: string, reportFailure: boolean) => {
      const requestId = connectionRequestIdRef.current + 1
      connectionRequestIdRef.current = requestId
      connectionCheckingRef.current = true
      setSettingsUi((current) => ({
        ...current,
        snapshot: { ...current.snapshot, connection: { kind: "checking" } },
      }))
      try {
        const connection = await api.getConnection(meatWatchSystemId)
        if (connectionRequestIdRef.current === requestId) {
          setSettingsUi((current) => ({
            ...current,
            snapshot: { ...current.snapshot, connection },
          }))
        }
      } catch {
        if (connectionRequestIdRef.current === requestId) {
          setSettingsUi((current) => ({
            ...current,
            settingsFeedback: reportFailure
              ? {
                  message: "MeatWatch 연결 상태를 확인하지 못했습니다.",
                  tone: "error",
                }
              : current.settingsFeedback,
            snapshot: {
              ...current.snapshot,
              connection: { kind: "blocked", reason: "network_failure" },
            },
          }))
        }
      } finally {
        if (connectionRequestIdRef.current === requestId) {
          connectionCheckingRef.current = false
        }
      }
    },
    [api],
  )

  useEffect(() => {
    let active = true
    api
      .getSnapshot()
      .then((nextSnapshot) => {
        if (active) {
          setSettingsUi((current) => ({
            ...current,
            draftSettings: nextSnapshot.settings,
            snapshot: nextSnapshot,
          }))
          void checkConnection(nextSnapshot.settings.meatWatchSystemId, false)
        }
      })
      .catch(() => {
        if (active) {
          setValidationFailure({
            kind: "blocked",
            message: "저장된 설정을 불러오지 못했습니다. 설정 화면에서 경로를 다시 확인하세요.",
            reason: "settings_load_failed",
          })
        }
      })
      .finally(() => {
        if (active) {
          setSettingsUi((current) => ({ ...current, loadingSnapshot: false }))
        }
      })
    return () => {
      active = false
      connectionRequestIdRef.current += 1
      connectionCheckingRef.current = false
    }
  }, [api, checkConnection, setValidationFailure])

  async function choosePath(key: PathSettingKey) {
    const pickers: Record<PathSettingKey, () => Promise<string | null>> = {
      archiveDirectory: api.chooseArchiveDirectory,
      inventoryWorkbook: api.chooseInventoryWorkbook,
      labelFolder: api.chooseLabelFolder,
      outputDirectory: api.chooseOutputDirectory,
    }
    try {
      const selectedPath = await pickers[key]()
      if (selectedPath !== null) {
        setSettingsUi((current) => ({
          ...current,
          draftSettings: { ...current.draftSettings, [key]: selectedPath },
          settingsFeedback: null,
        }))
      }
    } catch {
      setSettingsUi((current) => ({
        ...current,
        settingsFeedback: {
          message: "파일 선택 창을 열지 못했습니다. 다시 시도하세요.",
          tone: "error",
        },
      }))
    }
  }

  async function saveSettings() {
    setSettingsUi((current) => ({ ...current, saving: true, settingsFeedback: null }))
    try {
      const nextSnapshot = await api.saveSettings(draftSettings)
      setSettingsUi((current) => ({
        ...current,
        draftSettings: nextSnapshot.settings,
        settingsFeedback: { message: "설정을 저장했습니다.", tone: "success" },
        snapshot: nextSnapshot,
      }))
      void checkConnection(nextSnapshot.settings.meatWatchSystemId, false)
    } catch {
      setSettingsUi((current) => ({
        ...current,
        settingsFeedback: {
          message: "설정을 저장하지 못했습니다. 경로 접근 권한을 확인하세요.",
          tone: "error",
        },
      }))
    } finally {
      setSettingsUi((current) => ({ ...current, saving: false }))
    }
  }

  async function chooseExcludedLabels() {
    try {
      selectExcludedLabels(await api.chooseExcludedLabels())
      setSettingsUi((current) => ({ ...current, settingsFeedback: null }))
    } catch {
      setSettingsUi((current) => ({
        ...current,
        settingsFeedback: {
          message: "예외 파일 선택 창을 열지 못했습니다. 다시 시도하세요.",
          tone: "error",
        },
      }))
    }
  }

  async function refreshConnection() {
    if (connectionCheckingRef.current || saving) return
    setSettingsUi((current) => ({ ...current, settingsFeedback: null }))
    await checkConnection(draftSettings.meatWatchSystemId, true)
  }

  async function openSplitLabelFolders() {
    if (splitFoldersOpeningRef.current) return
    splitFoldersOpeningRef.current = true
    setSplitFoldersOpening(true)
    setSplitFolderFeedback(null)
    try {
      const response = await api.openSplitLabelFolders()
      setSplitFolderFeedback(
        response.kind === "opened"
          ? {
              message: "수정한 소고기·돼지고기 폴더를 나란히 열었습니다.",
              tone: "success",
            }
          : { message: response.message, tone: "error" },
      )
    } catch {
      setSplitFolderFeedback({
        message: "수정한 라벨 폴더를 열지 못했습니다. 검증 결과를 확인하세요.",
        tone: "error",
      })
    } finally {
      splitFoldersOpeningRef.current = false
      setSplitFoldersOpening(false)
    }
  }

  function navigate(nextView: AppView) {
    if (validationRunning && nextView !== view) return
    if (saving && nextView !== "settings") return
    if (nextView !== view) {
      if (nextView === "bulk" || nextView === "individual") {
        changeValidationMode(nextView)
      }
      flushSync(() => setView(nextView))
    }
    const pageHeading = document.querySelector<HTMLElement>(".page-heading h1")
    if (pageHeading !== null) {
      document.documentElement.scrollTop = 0
      document.body.scrollTop = 0
      const mainContent = document.getElementById("main-content")
      if (mainContent !== null) {
        mainContent.scrollTop = 0
      }
      pageHeading.focus({ preventScroll: true })
    }
  }

  return (
    <AppShell
      activeView={view}
      disabledViews={
        validationRunning
          ? view === "bulk"
            ? ["individual", "settings"]
            : ["bulk", "settings"]
          : saving
            ? ["bulk", "individual"]
            : []
      }
      onNavigate={navigate}
      splitFolderAction={
        result?.kind === "completed" && (result.outputPath?.trim().length ?? 0) > 0
          ? {
              disabled: splitFoldersOpening,
              feedback: splitFolderFeedback,
              onOpen: openSplitLabelFolders,
              opening: splitFoldersOpening,
            }
          : undefined
      }
      status={shellStatus}
    >
      {view === "bulk" || view === "individual" ? (
        <ValidationView
          actionState={actionState}
          connection={snapshot.connection}
          excludedLabelCount={excludedLabelPaths.length}
          excludedLabelPaths={excludedLabelPaths}
          individualLabelPath={individualLabelPath}
          labelList={labelList}
          mode={view}
          onChooseIndividualLabel={chooseIndividualLabel}
          onRun={runValidation}
          onStartNewRun={resetValidation}
          result={result}
          settings={snapshot.settings}
        />
      ) : (
        <SettingsView
          connection={snapshot.connection}
          excludedLabelPaths={excludedLabelPaths}
          feedback={settingsFeedback}
          labelList={labelList}
          onApiCredentialChange={(key, value) => {
            setSettingsUi((current) => ({
              ...current,
              draftSettings: { ...current.draftSettings, [key]: value },
              settingsFeedback: null,
            }))
          }}
          onChoose={choosePath}
          onChooseExcludedLabels={chooseExcludedLabels}
          onExcludedLabelRemove={removeExcludedLabel}
          onRefreshConnection={refreshConnection}
          onSave={saveSettings}
          onOpenAtLoginChange={(openAtLogin) => {
            setSettingsUi((current) => ({
              ...current,
              draftSettings: { ...current.draftSettings, openAtLogin },
              settingsFeedback: null,
            }))
          }}
          savedSettings={snapshot.settings}
          saving={saving}
          settings={draftSettings}
        />
      )}
    </AppShell>
  )
}
