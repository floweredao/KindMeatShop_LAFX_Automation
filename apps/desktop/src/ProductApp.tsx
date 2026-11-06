import { useCallback, useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import type {
  DesktopConnection,
  DesktopProductLinkPrompt,
  DesktopSettings,
  DesktopSnapshot,
  DesktopSourceConnection,
  DesktopTraceReadiness,
} from "../electron/contracts.ts"
import { AppShell, type AppView } from "./components/AppShell.tsx"
import { InlineAlert } from "./components/Feedback.tsx"
import { HistoryChoiceDialog } from "./components/HistoryChoiceDialog.tsx"
import { LabelBackupSettings } from "./components/LabelBackupSettings.tsx"
import { LedgerLabelMapDialog } from "./components/LedgerLabelMapDialog.tsx"
import { ProductMappingDialog } from "./components/ProductMappingDialog.tsx"
import { TemplateRegistrationSettings } from "./components/TemplateRegistrationSettings.tsx"
import { WorkspaceSettings } from "./components/WorkspaceSettings.tsx"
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
  readonly snapshot: Omit<DesktopSnapshot, "connection" | "traceReadiness">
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
  const [editingLink, setEditingLink] = useState<DesktopProductLinkPrompt | null>(null)
  const [mappingSaving, setMappingSaving] = useState(false)
  const [mappingSaveError, setMappingSaveError] = useState<string | null>(null)
  // Labels linked in the open product-link prompt; the run resumes once every label is linked.
  const [linkedMappingPaths, setLinkedMappingPaths] = useState<readonly string[]>([])
  const [skippedMappingPaths, setSkippedMappingPaths] = useState<readonly string[]>([])
  const [ledgerMapOpen, setLedgerMapOpen] = useState(false)
  // A link saved or removed outside a run is stored now but only affects the next run.
  const [linkChangePending, setLinkChangePending] = useState(false)
  const [returnToLedgerMap, setReturnToLedgerMap] = useState(false)
  const [exceptionBusy, setExceptionBusy] = useState(false)
  const [exceptionError, setExceptionError] = useState<string | null>(null)
  const [completionHistoryError, setCompletionHistoryError] = useState<string | null>(null)
  const [view, setView] = useState<AppView>("bulk")
  const [settingsUi, setSettingsUi] = useState<SettingsUiState>({
    draftSettings: emptySettings,
    loadingSnapshot: true,
    saving: false,
    settingsFeedback: null,
    snapshot: browserSnapshot,
  })
  const { draftSettings, saving, settingsFeedback } = settingsUi
  // Main-process snapshots contain data, not the renderer's live API check results.
  const [readiness, setReadiness] = useState<{
    readonly connection: DesktopConnection
    readonly traceReadiness: DesktopTraceReadiness
  }>({
    connection: browserSnapshot.connection,
    traceReadiness: {
      meatwatchImport: { kind: "unchecked" },
      mtraceDomestic: { kind: "unchecked" },
    },
  })
  const snapshot: DesktopSnapshot = { ...settingsUi.snapshot, ...readiness }
  const api =
    window.kindMeatDesktop ?? (scenario === "notices" ? noticeScenarioApi : browserDesktopApi)
  const {
    actionState,
    changeValidationMode,
    exceptionRows,
    validationMode,
    chooseIndividualLabel,
    excludedLabelPaths,
    individualLabelPath,
    labelList,
    resetValidation,
    result,
    runValidation,
    resumeValidation,
    selectExcludedLabels,
    setValidationFailure,
    removeExcludedLabel,
    validationProgress,
    validationRunning,
  } = useValidationWorkflow({
    api,
    initialResult: scenario === "notices" ? noticeScenarioResult : null,
    snapshot,
  })
  useEffect(() => {
    if (validationRunning) setLinkChangePending(false)
  }, [validationRunning])
  const shellStatus =
    snapshot.settings.labelFolder.trim() !== ""
      ? snapshot.connection.kind === "connected"
        ? "connected"
        : "api_required"
      : "settings_required"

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
      setReadiness({
        connection: { kind: "checking" },
        traceReadiness: {
          meatwatchImport: { kind: "checking", source: "meatwatch_import" },
          mtraceDomestic: { kind: "checking", source: "mtrace_domestic" },
        },
      })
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
        await Promise.all([
          meatWatchCheck().then((meatWatch) => {
            if (connectionRequestIdRef.current !== requestId) return
            // The refresh control follows MeatWatch's checking state. Once it is
            // available, a new check may supersede a still-pending Mtrace request.
            connectionCheckingRef.current = false
            setReadiness((current) => ({
              ...current,
              connection: meatWatch.connection,
              traceReadiness: {
                ...current.traceReadiness,
                meatwatchImport: meatWatch.source,
              },
            }))
          }),
          mtraceCheck().then((mtraceDomestic) => {
            if (connectionRequestIdRef.current !== requestId) return
            setReadiness((current) => ({
              ...current,
              traceReadiness: {
                ...current.traceReadiness,
                mtraceDomestic,
              },
            }))
          }),
        ])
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
          }))
          setReadiness({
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
          })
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
      const selected = await api.chooseExcludedLabels()
      if (api.saveExcludedLabels === undefined) selectExcludedLabels(selected)
      else {
        const next = await api.saveExcludedLabels([
          ...new Set([...excludedLabelPaths, ...selected]),
        ])
        setSettingsUi((current) => ({
          ...current,
          snapshot: next,
          settingsFeedback: {
            message: "예외 라벨을 저장했습니다.",
            tone: "success",
          },
        }))
      }
    } catch {
      setSettingsUi((current) => ({
        ...current,
        settingsFeedback: {
          message: "예외 처리할 라벨 선택 창을 열지 못했습니다. 다시 시도하세요.",
          tone: "error",
        },
      }))
    }
  }

  async function removeSavedExclusion(relativePath: string) {
    if (api.saveExcludedLabels === undefined) {
      removeExcludedLabel(relativePath)
      return
    }
    try {
      const next = await api.saveExcludedLabels(
        excludedLabelPaths.filter((path) => path !== relativePath),
      )
      setSettingsUi((current) => ({ ...current, snapshot: next, settingsFeedback: null }))
    } catch {
      setSettingsUi((current) => ({
        ...current,
        settingsFeedback: {
          message: "예외 라벨 저장에 실패했습니다. 다시 시도하세요.",
          tone: "error",
        },
      }))
    }
  }

  async function openOutputFolder(entryId: string) {
    if (api.openOutputFolder === undefined) {
      await openSplitLabelFolders(entryId)
      return
    }
    try {
      const response = await api.openOutputFolder(entryId)
      setSplitFolderFeedback(
        response.kind === "opened"
          ? { message: "출력 폴더를 열었습니다.", tone: "success" }
          : { message: response.message, tone: "error" },
      )
    } catch {
      setSplitFolderFeedback({
        message: "출력 폴더를 열지 못했습니다. 경로를 확인하세요.",
        tone: "error",
      })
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

  const handledMappingPaths = [...linkedMappingPaths, ...skippedMappingPaths]
  const pendingMapping =
    result?.kind === "mapping_required"
      ? result.mappings.find((next) => !handledMappingPaths.includes(next.relativePath))
      : undefined
  const mappingPosition =
    result?.kind === "mapping_required"
      ? { index: handledMappingPaths.length + 1, total: result.mappings.length }
      : undefined
  // A new run result starts a new list of labels to link.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the result changes
  useEffect(() => {
    setLinkedMappingPaths([])
    setSkippedMappingPaths([])
  }, [result])

  function hasMappingAfter(relativePath: string): boolean {
    return (
      result?.kind === "mapping_required" &&
      result.mappings.some(
        (next) =>
          next.relativePath !== relativePath && !handledMappingPaths.includes(next.relativePath),
      )
    )
  }

  function skipMapping(relativePath: string) {
    if (mappingSaving) return
    setMappingSaveError(null)
    if (hasMappingAfter(relativePath))
      setSkippedMappingPaths((skipped) => [...skipped, relativePath])
    else void resumeValidation(undefined, [...skippedMappingPaths, relativePath])
  }

  async function changeException(operation: () => Promise<DesktopSnapshot | null>) {
    if (exceptionBusy) return
    setExceptionBusy(true)
    setExceptionError(null)
    try {
      const next = await operation()
      if (next !== null) setSettingsUi((current) => ({ ...current, snapshot: next }))
    } catch {
      setExceptionError("예외 라벨을 저장하지 못했어요. 다시 눌러 주세요.")
    } finally {
      setExceptionBusy(false)
    }
  }

  function excludeLabel(relativePath: string) {
    void changeException(async () => {
      if (api.saveExcludedLabels === undefined) {
        selectExcludedLabels([relativePath])
        return null
      }
      return api.saveExcludedLabels([...new Set([...excludedLabelPaths, relativePath])])
    })
  }

  function releaseException(relativePath: string) {
    void changeException(async () => {
      if (api.saveExcludedLabels === undefined) {
        removeExcludedLabel(relativePath)
        return null
      }
      return api.saveExcludedLabels(excludedLabelPaths.filter((path) => path !== relativePath))
    })
  }

  function keepException(relativePath: string) {
    void changeException(async () => {
      if (api.saveLabelException === undefined) throw new Error("Unavailable")
      return api.saveLabelException({ action: "keep_excluded", relativePath })
    })
  }

  async function openSourceFile(
    request: Parameters<NonNullable<typeof api.openSourceFile>>[0],
  ): Promise<string | null> {
    try {
      const response = await api.openSourceFile?.(request)
      return response === undefined || response.kind === "opened" ? null : response.message
    } catch {
      return "파일을 열지 못했어요. 다시 눌러 주세요."
    }
  }

  async function linkFromLedgerMap(relativePath: string) {
    if (api.getProductLinkCandidates === undefined) return
    setLedgerMapOpen(false)
    try {
      setMappingSaveError(null)
      setEditingLink(await api.getProductLinkCandidates(relativePath))
      setReturnToLedgerMap(true)
    } catch {
      setLedgerMapOpen(true)
    }
  }

  function finishEditingLink() {
    setEditingLink(null)
    if (returnToLedgerMap) {
      setReturnToLedgerMap(false)
      setLedgerMapOpen(true)
    }
  }

  async function saveMappingAndRerun(
    mapping: Extract<
      NonNullable<typeof result>,
      { readonly kind: "mapping_required" }
    >["mappings"][number],
    target: (typeof mapping)["candidates"][number],
  ) {
    if (api.saveProductLink === undefined || mappingSaving) return
    setMappingSaving(true)
    setMappingSaveError(null)
    try {
      const nextSnapshot = await api.saveProductLink({
        label: {
          partName: mapping.partName,
          relativePath: mapping.relativePath,
          species: mapping.species,
        },
        target: {
          category: target.category,
          productName: target.productName,
          origin: target.origin,
        },
      })
      setSettingsUi((current) => ({ ...current, snapshot: nextSnapshot }))
      if (editingLink !== null) {
        finishEditingLink()
        setLinkChangePending(true)
      } else if (hasMappingAfter(mapping.relativePath))
        setLinkedMappingPaths((linked) => [...linked, mapping.relativePath])
      else await resumeValidation(undefined, skippedMappingPaths)
    } catch {
      setMappingSaveError("상품 연결 규칙을 저장하지 못했습니다. 다시 선택하세요.")
    } finally {
      setMappingSaving(false)
    }
  }

  function runAfterLinkChange() {
    if (view === "settings") navigate(validationMode)
    void runValidation()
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

  const activeMapping = editingLink ?? pendingMapping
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
        result.splitFoldersAvailable === true &&
        (result.outputPath?.trim().length ?? 0) > 0
          ? {
              disabled: splitFoldersOpening,
              feedback: null,
              onOpen: () => openSplitLabelFolders(result.completionEntryId),
              opening: splitFoldersOpening,
            }
          : undefined
      }
      status={shellStatus}
    >
      {splitFolderFeedback === null ? null : (
        <InlineAlert tone={splitFolderFeedback.tone}>{splitFolderFeedback.message}</InlineAlert>
      )}
      {linkChangePending && !validationRunning ? (
        <div className="page-notice">
          <InlineAlert tone="info">
            <p>상품 연결을 바꿨어요. 다음 검증 실행 때 반영돼요.</p>
            <button
              className="secondary-button inline-alert-action"
              disabled={saving}
              onClick={runAfterLinkChange}
              type="button"
            >
              지금 검증 실행
            </button>
          </InlineAlert>
        </div>
      ) : null}
      {view === "bulk" || view === "individual" ? (
        <ValidationView
          actionState={actionState}
          completionHistory={snapshot.completionHistory ?? []}
          completionHistoryError={completionHistoryError}
          connection={snapshot.connection}
          excludedLabelCount={
            exceptionRows.length === 0
              ? excludedLabelPaths.length
              : exceptionRows.filter((row) => row.kind !== "active").length
          }
          excludedLabelPaths={excludedLabelPaths}
          exceptions={{
            busy: exceptionBusy,
            error: exceptionError,
            onExclude: excludeLabel,
            onKeepExcluded: keepException,
            onRelease: releaseException,
            rows: exceptionRows,
          }}
          individualLabelPath={individualLabelPath}
          labelList={labelList}
          mode={view}
          onAcceptHistoryReviews={api.acceptHistoryReviews}
          onChooseIndividualLabel={chooseIndividualLabel}
          onClearHistory={clearCompletionHistory}
          onOpenHistoryOutput={(entryId) => void openOutputFolder(entryId)}
          onOpenLedgerMap={() => setLedgerMapOpen(true)}
          {...(api.openSourceFile === undefined ? {} : { onOpenSource: openSourceFile })}
          onRun={runValidation}
          onStartNewRun={resetValidation}
          progress={validationProgress}
          result={result}
          settings={snapshot.settings}
        />
      ) : (
        <SettingsView
          templatePanel={
            <TemplateRegistrationSettings
              api={api}
              disabled={saving || draftSettings.labelFolder !== snapshot.settings.labelFolder}
              labelFolder={snapshot.settings.labelFolder}
              onBusyChange={(busy) => setSettingsUi((current) => ({ ...current, saving: busy }))}
            />
          }
          backupPanel={
            <LabelBackupSettings
              api={api}
              disabled={saving || draftSettings.labelFolder !== snapshot.settings.labelFolder}
              labelFolder={snapshot.settings.labelFolder}
              onBusyChange={(busy) => setSettingsUi((current) => ({ ...current, saving: busy }))}
              onRestored={async () => {
                const next = await api.getSnapshot()
                setSettingsUi((current) => ({ ...current, snapshot: next }))
                resetValidation()
              }}
            />
          }
          workspacePanel={
            <WorkspaceSettings
              workspace={snapshot.workspace}
              api={api}
              labelPaths={labelList.kind === "loaded" ? labelList.relativePaths : []}
              disabled={saving || draftSettings.labelFolder !== snapshot.settings.labelFolder}
              onSnapshot={(next) => setSettingsUi((current) => ({ ...current, snapshot: next }))}
              onEditLink={(mapping) => {
                setMappingSaveError(null)
                setEditingLink(mapping)
              }}
              onOpenLedgerMap={() => setLedgerMapOpen(true)}
              onProductLinkRemoved={() => setLinkChangePending(true)}
            />
          }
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
          onExcludedLabelRemove={(path) => void removeSavedExclusion(path)}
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
      {result?.kind === "history_choice_required" ? (
        <HistoryChoiceDialog
          key={JSON.stringify(result.items)}
          items={result.items}
          pending={validationRunning}
          onCancel={resetValidation}
          onSubmit={(choices) => void resumeValidation(choices)}
        />
      ) : null}
      {activeMapping !== undefined ? (
        <ProductMappingDialog
          error={mappingSaveError}
          mapping={activeMapping}
          key={activeMapping.relativePath}
          onCancel={() => {
            setMappingSaveError(null)
            if (editingLink !== null) finishEditingLink()
            else resetValidation()
          }}
          onSelect={(candidate) => {
            const mapping = editingLink ?? pendingMapping
            if (mapping !== undefined) void saveMappingAndRerun(mapping, candidate)
          }}
          {...(editingLink === null && validationMode === "bulk"
            ? { onSkip: () => skipMapping(activeMapping.relativePath) }
            : {})}
          {...(editingLink === null && mappingPosition !== undefined
            ? { position: mappingPosition }
            : {})}
          saving={mappingSaving || validationRunning}
        />
      ) : null}
      {ledgerMapOpen ? (
        <LedgerLabelMapDialog
          api={api}
          onClose={() => setLedgerMapOpen(false)}
          onLink={(relativePath) => void linkFromLedgerMap(relativePath)}
        />
      ) : null}
    </AppShell>
  )
}
