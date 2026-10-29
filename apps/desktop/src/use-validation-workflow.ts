import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type {
  DesktopHistoryChoice,
  DesktopHistoryCorrection,
  DesktopLabelListResult,
  DesktopSnapshot,
  DesktopValidationProgress,
  DesktopValidationRequest,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import type { ActionState } from "./components/ActionButton.tsx"
import type { ExclusionLabelListState } from "./components/ExclusionLabelList.tsx"
import type { ValidationMode } from "./components/ValidationModeTabs.tsx"
import { classifyLabelExceptions, type LabelExceptionRow } from "./label-exceptions.ts"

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

const progressStages: ReadonlySet<unknown> = new Set([
  "preparing",
  "checking",
  "saving",
  "recording",
])

function isValidationProgress(value: DesktopValidationProgress): boolean {
  return (
    progressStages.has(value.stage) &&
    Number.isInteger(value.completed) &&
    Number.isInteger(value.total) &&
    value.completed >= 0 &&
    value.completed <= Math.max(value.total, 0)
  )
}

export function useValidationWorkflow({ api, initialResult, snapshot }: ValidationWorkflowInput) {
  const [actionState, setActionState] = useState<ActionState>("idle")
  const [result, setResult] = useState<DesktopValidationResult | null>(initialResult)
  const [progress, setProgress] = useState<DesktopValidationProgress | null>(null)
  const [scope, setScope] = useState<ValidationScopeState>({
    excludedLabelPaths:
      snapshot.workspace?.kind === "ready"
        ? snapshot.workspace.exclusions.map((entry) => entry.relativePath)
        : [],
    individualLabelPath: "",
    labelList: { kind: "idle" },
    mode: "bulk",
  })
  const lastRequest = useRef<DesktopValidationRequest | null>(null)
  const running = useRef(false)
  const labelListRequestId = useRef(0)
  useEffect(() => {
    if (snapshot.workspace === undefined) return
    setScope((current) => ({
      ...current,
      excludedLabelPaths:
        snapshot.workspace?.kind === "ready"
          ? snapshot.workspace.exclusions.map((entry) => entry.relativePath)
          : [],
    }))
  }, [snapshot.workspace])
  const validationRunning = actionState === "loading"
  const workspace = snapshot.workspace?.kind === "ready" ? snapshot.workspace : null
  const exceptionRows: readonly LabelExceptionRow[] = useMemo(() => {
    if (scope.labelList.kind !== "loaded") return []
    const saved = workspace?.exclusions ?? []
    const registeredAt = new Date().toISOString()
    // Without a persisting bridge, exclusions chosen this session live only in scope.
    const sessionOnly = scope.excludedLabelPaths
      .filter((path) => !saved.some((entry) => entry.relativePath === path))
      .map((relativePath) => ({ registeredAt, relativePath, workspaceId: "" }))
    return classifyLabelExceptions({
      exclusions: [...saved, ...sessionOnly],
      labelList: scope.labelList,
      now: Date.now(),
      releases: workspace?.autoExceptionReleases ?? [],
    })
  }, [scope.excludedLabelPaths, scope.labelList, workspace])
  const autoExcludedPaths = exceptionRows.flatMap((row) =>
    row.kind === "auto" ? [row.relativePath] : [],
  )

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
      }
    } catch {
      setResult({
        kind: "blocked",
        message: "개별 라벨 선택 창을 열지 못했습니다.",
        reason: "label_picker_failed",
      })
    }
  }

  async function executeValidation(
    request: DesktopValidationRequest,
    preserveResult = false,
  ): Promise<DesktopValidationResult | null> {
    if (running.current) return null
    running.current = true
    lastRequest.current = request
    setActionState("loading")
    setProgress(null)
    if (!preserveResult) setResult(null)
    const unsubscribe = api.onValidationProgress?.((next) => {
      if (isValidationProgress(next)) setProgress(next)
    })
    try {
      const nextResult = await api.runValidation(request)
      setResult(nextResult)
      if (nextResult.kind === "blocked" && nextResult.reason === "label_inventory_changed") {
        void loadLabelFiles()
      }
      setActionState(
        nextResult.kind === "completed"
          ? "success"
          : nextResult.kind === "history_review_required"
            ? "idle"
            : "error",
      )
      return nextResult
    } catch {
      const failure: DesktopValidationResult = {
        kind: "blocked",
        message: "검증을 시작하지 못했습니다. 설정과 파일 접근 권한을 확인하세요.",
        reason: "desktop_validation_failed",
      }
      setResult(failure)
      setActionState("error")
      return failure
    } finally {
      unsubscribe?.()
      setProgress(null)
      running.current = false
    }
  }

  async function resumeValidation(
    historyChoices?: readonly DesktopHistoryChoice[],
    skippedLabelPaths: readonly string[] = [],
  ) {
    const previous = lastRequest.current
    if (previous === null) return null
    return executeValidation(
      {
        ...previous,
        ...(historyChoices === undefined ? {} : { historyChoices }),
        ...(previous.mode === "bulk" && skippedLabelPaths.length > 0
          ? {
              excludedLabelPaths: [
                ...new Set([...previous.excludedLabelPaths, ...skippedLabelPaths]),
              ],
            }
          : {}),
      },
      true,
    )
  }

  async function runValidation(
    historyCorrection?: DesktopHistoryCorrection,
    exclusionOverride = false,
  ): Promise<DesktopValidationResult | null> {
    if (historyCorrection === undefined && result?.kind === "history_review_required")
      return resumeValidation()
    if (historyCorrection !== undefined) {
      const separator = snapshot.settings.labelFolder.includes("\\") ? "\\" : "/"
      const root = snapshot.settings.labelFolder.replace(/[\\/]+$/u, "")
      return executeValidation({
        mode: "individual",
        labelPath: `${root}${separator}${historyCorrection.relativePath.replaceAll("/", separator)}`,
        historyCorrection,
        ...(exclusionOverride ? { exclusionOverride: true } : {}),
      })
    }
    return executeValidation(
      scope.mode === "bulk"
        ? {
            mode: "bulk",
            excludedLabelPaths: [
              ...new Set([...scope.excludedLabelPaths, ...autoExcludedPaths]),
            ].filter(
              (path) =>
                scope.labelList.kind === "loaded" && scope.labelList.relativePaths.includes(path),
            ),
            listedLabelFolder:
              scope.labelList.kind === "loaded"
                ? scope.labelList.labelFolder
                : snapshot.settings.labelFolder,
            listedLabelPaths:
              scope.labelList.kind === "loaded" ? scope.labelList.relativePaths : [],
          }
        : { mode: "individual", labelPath: scope.individualLabelPath },
    )
  }

  function resetValidation() {
    lastRequest.current = null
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
    },
    chooseIndividualLabel,
    autoExcludedPaths,
    exceptionRows,
    excludedLabelPaths: scope.excludedLabelPaths,
    individualLabelPath: scope.individualLabelPath,
    labelList: scope.labelList,
    reloadLabelList: () => {
      if (validationRunning) return
      void loadLabelFiles()
    },
    resetValidation,
    result,
    runValidation,
    resumeValidation,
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
    },
    setValidationFailure,
    removeExcludedLabel: (relativePath: string) => {
      if (validationRunning) return
      setScope((current) => ({
        ...current,
        excludedLabelPaths: current.excludedLabelPaths.filter(
          (candidate) => candidate !== relativePath,
        ),
      }))
    },
    validationMode: scope.mode,
    validationProgress: progress,
    validationRunning,
  }
}
