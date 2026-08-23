import { FileSpreadsheet, FolderOpen, RotateCcw, TriangleAlert } from "lucide-react"
import { formatDisplayPath } from "../display-path.ts"

type FileSettingFieldProps = {
  readonly disabled?: boolean
  readonly fieldId?: string
  readonly hint?: string
  readonly kind: "folder" | "workbook"
  readonly label: string
  readonly onChoose?: () => void
  readonly path: string
  readonly required?: boolean
  readonly state: "changed" | "empty" | "selected" | "unreadable"
}

export function FileSettingField({
  disabled = false,
  fieldId,
  hint = "원본 파일은 수정하지 않습니다.",
  kind,
  label,
  onChoose,
  path,
  required = false,
  state,
}: FileSettingFieldProps) {
  const Icon = kind === "folder" ? FolderOpen : FileSpreadsheet
  const invalid = state === "unreadable"
  const resolvedFieldId = fieldId ?? `${kind}-${state}`

  return (
    <div className="file-setting-field" data-state={state}>
      <div className="file-setting-label">
        <Icon aria-hidden="true" />
        <span>
          <span className="file-setting-title">
            <strong>{label}</strong>
            {required ? <em>필수</em> : null}
          </span>
          <small>{path ? formatDisplayPath(path) : "아직 선택하지 않았습니다"}</small>
        </span>
      </div>
      <button
        aria-describedby={`${resolvedFieldId}-hint`}
        aria-label={`${label} ${path ? "다시 선택" : "선택"}`}
        disabled={disabled}
        onClick={onChoose}
        type="button"
      >
        {state === "changed" ? <RotateCcw aria-hidden="true" /> : null}
        {invalid ? <TriangleAlert aria-hidden="true" /> : null}
        {path ? "다시 선택" : "선택"}
      </button>
      <small id={`${resolvedFieldId}-hint`} className={invalid ? "field-error" : "field-hint"}>
        {invalid
          ? "경로를 읽을 수 없습니다. 다시 선택하세요."
          : state === "changed"
            ? "저장되지 않은 변경 사항입니다."
            : hint}
      </small>
    </div>
  )
}
