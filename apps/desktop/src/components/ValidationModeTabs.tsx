import { Files, FileText } from "lucide-react"

export type ValidationMode = "bulk" | "individual"

type ValidationModeTabsProps = {
  readonly disabled?: boolean
  readonly mode: ValidationMode
  readonly onChange: (mode: ValidationMode) => void
}

export function ValidationModeTabs({ disabled = false, mode, onChange }: ValidationModeTabsProps) {
  return (
    <div className="validation-mode-tabs" role="tablist" aria-label="라벨 수정 범위">
      <button
        aria-selected={mode === "bulk"}
        disabled={disabled}
        onClick={() => onChange("bulk")}
        role="tab"
        type="button"
      >
        <Files aria-hidden="true" />
        <span>
          <strong>전체 라벨 수정</strong>
          <small>폴더 안의 모든 라벨</small>
        </span>
      </button>
      <button
        aria-selected={mode === "individual"}
        disabled={disabled}
        onClick={() => onChange("individual")}
        role="tab"
        type="button"
      >
        <FileText aria-hidden="true" />
        <span>
          <strong>개별 라벨 수정</strong>
          <small>선택한 라벨 하나만</small>
        </span>
      </button>
    </div>
  )
}
