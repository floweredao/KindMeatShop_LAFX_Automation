import { Files, FileText } from "lucide-react"

export type ValidationMode = "bulk" | "individual"

type ValidationModeTabsProps = {
  readonly disabled?: boolean
  readonly mode: ValidationMode
  readonly onChange: (mode: ValidationMode) => void
}

export function ValidationModeTabs({ disabled = false, mode, onChange }: ValidationModeTabsProps) {
  return (
    <fieldset className="validation-mode-tabs">
      <legend className="sr-only">라벨 수정 범위</legend>
      <label className="validation-mode-option">
        <input
          checked={mode === "bulk"}
          disabled={disabled}
          name="validation-mode"
          onChange={() => onChange("bulk")}
          type="radio"
          value="bulk"
        />
        <Files aria-hidden="true" />
        <span>
          <strong>전체 라벨 수정</strong>
          <small>폴더 안의 모든 라벨</small>
        </span>
      </label>
      <label className="validation-mode-option">
        <input
          checked={mode === "individual"}
          disabled={disabled}
          name="validation-mode"
          onChange={() => onChange("individual")}
          type="radio"
          value="individual"
        />
        <FileText aria-hidden="true" />
        <span>
          <strong>개별 라벨 수정</strong>
          <small>선택한 라벨 하나만</small>
        </span>
      </label>
    </fieldset>
  )
}
