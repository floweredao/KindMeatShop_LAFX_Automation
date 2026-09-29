import { FolderOpen } from "lucide-react"
import { formatDisplayPath } from "../display-path.ts"

type IndividualLabelPickerProps = {
  readonly disabled?: boolean
  readonly onChoose: () => void
  readonly path: string
}

export function IndividualLabelPicker({
  disabled = false,
  onChoose,
  path,
}: IndividualLabelPickerProps) {
  return (
    <section className="individual-label-picker" aria-labelledby="individual-label-title">
      <span className="individual-label-mark">
        <FolderOpen aria-hidden="true" />
      </span>
      <div>
        <h3 id="individual-label-title">수정할 개별 라벨</h3>
        <p
          className={
            path ? "individual-label-detail individual-label-path" : "individual-label-detail"
          }
        >
          {path ? formatDisplayPath(path) : "설정된 라벨 폴더 안의 .lafx 파일을 선택하세요."}
        </p>
      </div>
      <button className="secondary-button" disabled={disabled} onClick={onChoose} type="button">
        {path ? "다시 선택" : "개별 라벨 선택"}
      </button>
    </section>
  )
}
