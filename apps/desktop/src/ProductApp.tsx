import { useEffect, useState } from "react"
import { flushSync } from "react-dom"
import type {
  DesktopSettings,
  DesktopSnapshot,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import type { ActionState } from "./components/ActionButton.tsx"
import { AppShell } from "./components/AppShell.tsx"
import type { ValidationMode } from "./components/ValidationModeTabs.tsx"
import {
  browserDesktopApi,
  browserSnapshot,
  emptySettings,
  noticeScenarioApi,
  noticeScenarioResult,
} from "./product-scenarios.ts"
import { SettingsView } from "./views/SettingsView.tsx"
import { ValidationView } from "./views/ValidationView.tsx"

type ProductAppProps = { readonly scenario?: "notices" }
type PathSettingKey = "archiveDirectory" | "inventoryWorkbook" | "labelFolder" | "outputDirectory"

function connectedDesktopApi(): KindMeatDesktopApi | undefined {
  return Reflect.get(window, "kindMeatDesktop") as KindMeatDesktopApi | undefined
}

export function ProductApp({ scenario }: ProductAppProps) {
  const [view, setView] = useState<"settings" | "validation">("validation")
  const [snapshot, setSnapshot] = useState<DesktopSnapshot>(browserSnapshot)
  const [draftSettings, setDraftSettings] = useState<DesktopSettings>(emptySettings)
  const [loadingSnapshot, setLoadingSnapshot] = useState(true)
  const [saving, setSaving] = useState(false)
  const [settingsFeedback, setSettingsFeedback] = useState<{
    readonly message: string
    readonly tone: "error" | "success"
  } | null>(null)
  const [actionState, setActionState] = useState<ActionState>("idle")
  const [result, setResult] = useState<DesktopValidationResult | null>(
    scenario === "notices" ? noticeScenarioResult : null,
  )
  const [validationMode, setValidationMode] = useState<ValidationMode>("bulk")
  const [individualLabelPath, setIndividualLabelPath] = useState("")
  const api =
    connectedDesktopApi() ?? (scenario === "notices" ? noticeScenarioApi : browserDesktopApi)
  const shellStatus =
    snapshot.settings.archiveDirectory.trim() !== "" &&
    snapshot.settings.labelFolder.trim() !== "" &&
    snapshot.settings.outputDirectory.trim() !== ""
      ? snapshot.connection.kind === "connected"
        ? "connected"
        : "cold_ready"
      : snapshot.connection.kind === "connected"
        ? "settings_required"
        : "api_required"

  useEffect(() => {
    let active = true
    api
      .getSnapshot()
      .then((nextSnapshot) => {
        if (active) {
          setSnapshot(nextSnapshot)
          setDraftSettings(nextSnapshot.settings)
        }
      })
      .catch(() => {
        if (active) {
          setResult({
            kind: "blocked",
            message: "저장된 설정을 불러오지 못했습니다. 설정 화면에서 경로를 다시 확인하세요.",
            reason: "settings_load_failed",
          })
        }
      })
      .finally(() => {
        if (active) setLoadingSnapshot(false)
      })
    return () => {
      active = false
    }
  }, [api])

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
        setDraftSettings((current) => ({ ...current, [key]: selectedPath }))
        setSettingsFeedback(null)
      }
    } catch {
      setSettingsFeedback({
        message: "파일 선택 창을 열지 못했습니다. 다시 시도하세요.",
        tone: "error",
      })
    }
  }

  async function chooseIndividualLabel() {
    try {
      const selectedPath = await api.chooseIndividualLabel()
      if (selectedPath !== null) {
        setIndividualLabelPath(selectedPath)
        setResult(null)
        setActionState("idle")
      }
    } catch {
      setResult({
        kind: "blocked",
        message: "개별 라벨 선택 창을 열지 못했습니다.",
        reason: "label_picker_failed",
      })
    }
  }

  async function saveSettings() {
    setSaving(true)
    setSettingsFeedback(null)
    try {
      const nextSnapshot = await api.saveSettings(draftSettings)
      setSnapshot(nextSnapshot)
      setDraftSettings(nextSnapshot.settings)
      setSettingsFeedback({ message: "설정을 저장했습니다.", tone: "success" })
    } catch {
      setSettingsFeedback({
        message: "설정을 저장하지 못했습니다. 경로 접근 권한을 확인하세요.",
        tone: "error",
      })
    } finally {
      setSaving(false)
    }
  }

  async function refreshConnection() {
    try {
      const nextSnapshot = await api.getSnapshot()
      setSnapshot((current) => ({ ...current, connection: nextSnapshot.connection }))
      setSettingsFeedback(null)
    } catch {
      setSettingsFeedback({ message: "MeatWatch 연결 상태를 확인하지 못했습니다.", tone: "error" })
    }
  }

  async function runValidation() {
    setActionState("loading")
    setResult(null)
    try {
      const request =
        validationMode === "bulk"
          ? { mode: "bulk" as const }
          : { labelPath: individualLabelPath, mode: "individual" as const }
      const nextResult = await api.runValidation(request)
      setResult(nextResult)
      setActionState(nextResult.kind === "completed" ? "success" : "error")
    } catch {
      setResult({
        kind: "blocked",
        message: "검증을 시작하지 못했습니다. 설정과 파일 접근 권한을 확인하세요.",
        reason: "desktop_validation_failed",
      })
      setActionState("error")
    }
  }

  function changeValidationMode(mode: ValidationMode) {
    setValidationMode(mode)
    setResult(null)
    setActionState("idle")
  }

  function navigate(nextView: "settings" | "validation") {
    if (nextView !== view) flushSync(() => setView(nextView))
    const mainContent = document.getElementById("main-content")
    if (mainContent !== null) {
      document.documentElement.scrollTop = 0
      document.body.scrollTop = 0
      mainContent.scrollTop = 0
      mainContent.focus({ preventScroll: true })
    }
  }

  return (
    <AppShell activeView={view} onNavigate={navigate} status={shellStatus}>
      {view === "validation" ? (
        <ValidationView
          actionState={actionState}
          connection={snapshot.connection}
          individualLabelPath={individualLabelPath}
          loadingSnapshot={loadingSnapshot}
          mode={validationMode}
          onChooseIndividualLabel={chooseIndividualLabel}
          onModeChange={changeValidationMode}
          onRun={runValidation}
          result={result}
          settings={snapshot.settings}
        />
      ) : (
        <SettingsView
          connection={snapshot.connection}
          feedback={settingsFeedback}
          onChoose={choosePath}
          onRefreshConnection={refreshConnection}
          onSave={saveSettings}
          onSystemIdChange={(meatWatchSystemId) => {
            setDraftSettings((current) => ({ ...current, meatWatchSystemId }))
            setSettingsFeedback(null)
          }}
          onOpenAtLoginChange={(openAtLogin) => {
            setDraftSettings((current) => ({ ...current, openAtLogin }))
            setSettingsFeedback(null)
          }}
          savedSettings={snapshot.settings}
          saving={saving}
          settings={draftSettings}
        />
      )}
    </AppShell>
  )
}
