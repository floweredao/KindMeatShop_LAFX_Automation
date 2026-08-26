import { useCallback, useEffect, useRef, useState } from "react"
import type {
  DesktopLabelListResult,
  DesktopSnapshot,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import type { ActionState } from "./components/ActionButton.tsx"
import type { ExclusionLabelListState } from "./components/ExclusionLabelList.tsx"
import type { ValidationMode } from "./components/ValidationModeTabs.tsx"

type ValidationScopeState = {
  readonly excludedLabelPaths: readonly string[]
  readonly individualLabelPath: string
  readonly labelList: ExclusionLabelListState
  readonly mode: ValidationMode
}

type ValidationWorkflowInput = {
  readonly api: KindMeatDesktopApi
  readonly initialResult: DesktopValidationResult | null
  readonly snapshot: DesktopSnapshot
}

export function useValidationWorkflow({ api, initialResult, snapshot }: ValidationWorkflowInput) {
  const [actionState, setActionState] = useState<ActionState>("idle")
  const [result, setResult] = useState<DesktopValidationResult | null>(initialResult)
  const [scope, setScope] = useState<ValidationScopeState>({
    excludedLabelPaths: [],
    individualLabelPath: "",
    labelList: { kind: "idle" },
    mode: "bulk",
  })
  const labelListRequestId = useRef(0)
  const validationRunning = actionState === "loading"

  const loadLabelFiles = useCallback(async () => {
    const requestId = labelListRequestId.current + 1
    labelListRequestId.current = requestId
    if (snapshot.settings.labelFolder.trim() === "") {
      setScope((current) => ({
        ...current,
        excludedLabelPaths: [],
        labelList: { kind: "idle" },
      }))
      return
    }
    setScope((current) => ({
      ...current,
      excludedLabelPaths: [],
      labelList: { kind: "loading" },
    }))
    try {
      const nextList: DesktopLabelListResult = await api.listLabelFiles()
      if (labelListRequestId.current === requestId) {
        setScope((current) => ({ ...current, labelList: nextList }))
      }
    } catch {
      if (labelListRequestId.current === requestId) {
        setScope((current) => ({
          ...current,
          labelList: {
            kind: "unavailable",
            message: "원본 라벨 폴더의 파일 목록을 불러오지 못했습니다.",
          },
        }))
      }
    }
  }, [api, snapshot.settings.labelFolder])

  useEffect(() => {
    void loadLabelFiles()
    return () => {
      labelListRequestId.current += 1
    }
  }, [loadLabelFiles])

  async function chooseIndividualLabel() {
    if (validationRunning) return
    try {
      const selectedPath = await api.chooseIndividualLabel()
      if (selectedPath !== null) {
        setScope((current) => ({ ...current, individualLabelPath: selectedPath }))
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

  async function runValidation() {
    if (validationRunning) return
    setActionState("loading")
    setResult(null)
    try {
      const request =
        scope.mode === "bulk"
          ? {
              excludedLabelPaths: scope.excludedLabelPaths,
              listedLabelFolder:
                scope.labelList.kind === "loaded"
                  ? scope.labelList.labelFolder
                  : snapshot.settings.labelFolder,
              listedLabelPaths:
                scope.labelList.kind === "loaded" ? scope.labelList.relativePaths : [],
              mode: "bulk" as const,
            }
          : { labelPath: scope.individualLabelPath, mode: "individual" as const }
      const nextResult = await api.runValidation(request)
      setResult(nextResult)
      if (nextResult.kind === "blocked" && nextResult.reason === "label_inventory_changed") {
        void loadLabelFiles()
      }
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

  function resetValidation() {
    setResult(null)
    setActionState("idle")
  }

  const setValidationFailure = useCallback((failure: DesktopValidationResult) => {
    setResult(failure)
    setActionState("error")
  }, [])

  return {
    actionState,
    changeValidationMode: (mode: ValidationMode) => {
      if (validationRunning) return
      setScope((current) => ({ ...current, mode }))
      resetValidation()
    },
    chooseIndividualLabel,
    excludedLabelPaths: scope.excludedLabelPaths,
    individualLabelPath: scope.individualLabelPath,
    labelList: scope.labelList,
    reloadLabelList: () => {
      if (validationRunning) return
      resetValidation()
      void loadLabelFiles()
    },
    resetValidation,
    result,
    runValidation,
    selectExcludedLabels: (relativePaths: readonly string[]) => {
      if (validationRunning || scope.labelList.kind !== "loaded") return
      const availablePaths = new Set(scope.labelList.relativePaths)
      setScope((current) => ({
        ...current,
        excludedLabelPaths: [
          ...new Set([
            ...current.excludedLabelPaths,
            ...relativePaths.filter((relativePath) => availablePaths.has(relativePath)),
          ]),
        ],
      }))
      resetValidation()
    },
    setValidationFailure,
    toggleExcludedLabel: (relativePath: string) => {
      if (validationRunning) return
      setScope((current) => ({
        ...current,
        excludedLabelPaths: current.excludedLabelPaths.includes(relativePath)
          ? current.excludedLabelPaths.filter((candidate) => candidate !== relativePath)
          : [...current.excludedLabelPaths, relativePath],
      }))
      resetValidation()
    },
    validationMode: scope.mode,
    validationRunning,
  }
}
