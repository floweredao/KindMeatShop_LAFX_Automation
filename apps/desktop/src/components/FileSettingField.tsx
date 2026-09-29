import { FileSpreadsheet, FolderOpen, TriangleAlert } from "lucide-react"
import { formatDisplayPath } from "../display-path.ts"
import { StatusBadge } from "./Status.tsx"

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
      <Icon aria-hidden="true" className="settings-row-icon" />
      <span className="settings-row-text">
        <span className="file-setting-title">
          <strong>{label}</strong>
          {required ? (
            <span className="status-badge" data-tone="neutral">
              필수
            </span>
          ) : null}
          {state === "changed" ? <StatusBadge tone="warning">저장 전</StatusBadge> : null}
        </span>
        {path ? (
          <span className="settings-path">{formatDisplayPath(path)}</span>
        ) : (
          <span className="file-setting-empty">아직 선택하지 않았습니다</span>
        )}
        <small id={`${resolvedFieldId}-hint`} className={invalid ? "field-error" : "field-hint"}>
          {invalid ? <TriangleAlert aria-hidden="true" /> : null}
          {invalid
            ? "경로를 읽을 수 없습니다. 다시 선택하세요."
            : state === "changed"
              ? "저장되지 않은 변경 사항입니다."
              : hint}
        </small>
      </span>
      <button
        aria-describedby={`${resolvedFieldId}-hint`}
        aria-label={`${label} ${path ? "다시 선택" : "선택"}`}
        className="secondary-button"
        disabled={disabled}
        onClick={onChoose}
        type="button"
      >
        {path ? "다시 선택" : "선택"}
      </button>
    </div>
  )
}
