import { useCallback, useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import type {
  DesktopConnection,
  DesktopSettings,
  DesktopSnapshot,
  DesktopSourceConnection,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { AppShell, type AppView } from "./components/AppShell.tsx"
import { ProductMappingDialog } from "./components/ProductMappingDialog.tsx"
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
  const [mappingSaving, setMappingSaving] = useState(false)
  const [mappingSaveError, setMappingSaveError] = useState<string | null>(null)
  const [completionHistoryError, setCompletionHistoryError] = useState<string | null>(null)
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

  useEffect(() => {
    if (result?.kind !== "completed") return
    let active = true
    setCompletionHistoryError(null)
    api
      .getSnapshot()
      .then((nextSnapshot) => {
        if (active) {
          setSettingsUi((current) => ({ ...current, snapshot: nextSnapshot }))
        }
      })
      .catch(() => {
        if (active) {
          setCompletionHistoryError(
            "완료 내역을 다시 불러오지 못했습니다. 프로그램을 다시 열어 확인하세요.",
          )
        }
      })
    return () => {
      active = false
    }
  }, [api, result])

  const checkConnection = useCallback(
    async (
      credentials: Pick<DesktopSettings, "meatWatchSystemId" | "mtraceServiceKey">,
      reportFailure: boolean,
    ) => {
      const requestId = connectionRequestIdRef.current + 1
      connectionRequestIdRef.current = requestId
      connectionCheckingRef.current = true
      setSettingsUi((current) => ({
        ...current,
        snapshot: {
          ...current.snapshot,
          connection: { kind: "checking" },
          traceReadiness: {
            meatwatchImport: { kind: "unchecked" },
            mtraceDomestic: { kind: "checking", source: "mtrace_domestic" },
          },
        },
      }))
      try {
        const meatWatchCheck = async (): Promise<{
          readonly connection: DesktopConnection
          readonly source: DesktopSourceConnection | { readonly kind: "unchecked" }
        }> => {
          try {
            const source = await api.checkSourceConnection?.({
              source: "meatwatch_import",
              systemId: credentials.meatWatchSystemId,
            })
            if (source === undefined) {
              const connection = await api.getConnection(credentials.meatWatchSystemId)
              return {
                connection,
                source:
                  connection.kind === "connected"
                    ? { kind: "ready", source: "meatwatch_import" }
                    : connection.kind === "blocked"
                      ? {
                          kind: "unavailable",
                          reason: connection.reason,
                          source: "meatwatch_import",
                        }
                      : { kind: "unchecked" },
              }
            }
            return {
              connection:
                source.kind === "ready"
                  ? { kind: "connected" }
                  : {
                      kind: "blocked",
                      reason: source.reason,
                    },
              source,
            }
          } catch {
            return {
              connection: { kind: "blocked", reason: "network_failure" },
              source: {
                kind: "unavailable",
                reason: "network_failure",
                source: "meatwatch_import",
              },
            }
          }
        }
        const mtraceCheck = async (): Promise<
          DesktopSourceConnection | { readonly kind: "unchecked" }
        > => {
          if (api.checkSourceConnection === undefined) {
            return { kind: "unchecked" }
          }
          try {
            return await api.checkSourceConnection({
              serviceKey: credentials.mtraceServiceKey ?? "",
              source: "mtrace_domestic",
            })
          } catch {
            return { kind: "unavailable", reason: "network_failure", source: "mtrace_domestic" }
          }
        }
        const [meatWatch, mtraceDomestic] = await Promise.all([meatWatchCheck(), mtraceCheck()])
        if (connectionRequestIdRef.current === requestId) {
          setSettingsUi((current) => ({
            ...current,
            snapshot: {
              ...current.snapshot,
              connection: meatWatch.connection,
              traceReadiness: {
                meatwatchImport: meatWatch.source,
                mtraceDomestic,
              },
            },
          }))
        }
      } catch {
        if (connectionRequestIdRef.current === requestId) {
          setSettingsUi((current) => ({
            ...current,
            settingsFeedback: reportFailure
              ? {
                  message: "이력 조회 API 연결 상태를 확인하지 못했습니다.",
                  tone: "error",
                }
              : current.settingsFeedback,
            snapshot: {
              ...current.snapshot,
              connection: { kind: "blocked", reason: "network_failure" },
              traceReadiness: {
                meatwatchImport: {
                  kind: "unavailable",
                  reason: "network_failure",
                  source: "meatwatch_import",
                },
                mtraceDomestic: {
                  kind: "unavailable",
                  reason: "network_failure",
                  source: "mtrace_domestic",
                },
              },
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
          void checkConnection(nextSnapshot.settings, false)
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
      void checkConnection(nextSnapshot.settings, false)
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
    await checkConnection(draftSettings, true)
  }

  async function openSplitLabelFolders(entryId?: string) {
    if (splitFoldersOpeningRef.current) return
    splitFoldersOpeningRef.current = true
    setSplitFoldersOpening(true)
    setSplitFolderFeedback(null)
    try {
      const response = await api.openSplitLabelFolders(entryId)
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

  async function clearCompletionHistory() {
    if (api.clearCompletionHistory === undefined) return
    try {
      const nextSnapshot = await api.clearCompletionHistory()
      setCompletionHistoryError(null)
      setSettingsUi((current) => ({ ...current, snapshot: nextSnapshot }))
    } catch (error) {
      setCompletionHistoryError(
        "완료 내역을 초기화하지 못했습니다. 작업이 끝난 뒤 다시 시도하세요.",
      )
      throw error
    }
  }

  async function saveMappingAndRerun(
    mapping: Extract<
      NonNullable<typeof result>,
      { readonly kind: "mapping_required" }
    >["mappings"][number],
    target: (typeof mapping)["candidates"][number],
  ) {
    if (api.saveProductMapping === undefined || mappingSaving) return
    setMappingSaving(true)
    setMappingSaveError(null)
    try {
      const nextSnapshot = await api.saveProductMapping({
        label: { partName: mapping.partName, species: mapping.species },
        target,
      })
      setSettingsUi((current) => ({ ...current, snapshot: nextSnapshot }))
      await runValidation()
    } catch {
      setMappingSaveError("상품 연결 규칙을 저장하지 못했습니다. 다시 선택하세요.")
    } finally {
      setMappingSaving(false)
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
        result?.kind === "completed" &&
        result.completionEntryId !== undefined &&
        (result.outputPath?.trim().length ?? 0) > 0
          ? {
              disabled: splitFoldersOpening,
              feedback: splitFolderFeedback,
              onOpen: () => openSplitLabelFolders(result.completionEntryId),
              opening: splitFoldersOpening,
            }
          : undefined
      }
      status={shellStatus}
    >
      {view === "bulk" || view === "individual" ? (
        <ValidationView
          actionState={actionState}
          completionHistory={snapshot.completionHistory ?? []}
          completionHistoryError={completionHistoryError}
          connection={snapshot.connection}
          excludedLabelCount={excludedLabelPaths.length}
          individualLabelPath={individualLabelPath}
          labelList={labelList}
          mode={view}
          onChooseIndividualLabel={chooseIndividualLabel}
          onClearHistory={clearCompletionHistory}
          onOpenHistoryOutput={(entryId) => void openSplitLabelFolders(entryId)}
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
          mtraceConnection={snapshot.traceReadiness?.mtraceDomestic ?? { kind: "unchecked" }}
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
      {result?.kind === "mapping_required" && result.mappings[0] !== undefined ? (
        <ProductMappingDialog
          error={mappingSaveError}
          mapping={result.mappings[0]}
          onCancel={() => {
            setMappingSaveError(null)
            resetValidation()
          }}
          onSelect={(candidate) => {
            const mapping = result.mappings[0]
            if (mapping !== undefined) void saveMappingAndRerun(mapping, candidate)
          }}
          saving={mappingSaving}
        />
      ) : null}
    </AppShell>
  )
}
