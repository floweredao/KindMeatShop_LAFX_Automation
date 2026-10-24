import { useId } from "react"
import type {
  DesktopValidationProgress,
  DesktopValidationProgressStage,
} from "../../electron/contracts.ts"

const stageOrder: readonly DesktopValidationProgressStage[] = [
  "preparing",
  "checking",
  "saving",
  "recording",
]

const stageCopy: Readonly<Record<DesktopValidationProgressStage, string>> = {
  checking: "이력번호 조회와 라벨 검증",
  preparing: "라벨과 관리대장 읽기",
  recording: "완료 내역 저장",
  saving: "백업 후 라벨에 반영",
}

export function validationProgressPercent(progress: DesktopValidationProgress): number {
  switch (progress.stage) {
    case "preparing":
      return 2
    case "checking":
      return progress.total === 0 ? 85 : 5 + Math.floor((80 * progress.completed) / progress.total)
    case "saving":
      return 88
    case "recording":
      return 97
    default: {
      const unreachable: never = progress.stage
      return unreachable
    }
  }
}

function progressDetail(progress: DesktopValidationProgress): string {
  if (progress.stage === "checking" && progress.total > 0) {
    const remaining = progress.total - progress.completed
    return `라벨 ${progress.total}개 중 ${progress.completed}개 확인 · 남은 라벨 ${remaining}개`
  }
  if (progress.stage === "saving" && progress.total > 0) {
    return `확인을 마친 라벨 ${progress.total}개를 백업한 뒤 같은 파일에 반영합니다.`
  }
  if (progress.stage === "recording") return "이번 작업 결과를 완료 내역에 남깁니다."
  return "라벨 폴더와 이력번호 관리대장을 읽고 있습니다."
}

export function ValidationProgress({
  progress,
}: {
  readonly progress: DesktopValidationProgress | null
}) {
  const titleId = useId()
  const current = progress ?? { completed: 0, stage: "preparing", total: 0 }
  const percent = validationProgressPercent(current)
  const step = stageOrder.indexOf(current.stage) + 1
  const detail = progressDetail(current)

  return (
    <section aria-labelledby={titleId} className="validation-progress">
      <div className="validation-progress-head">
        <h3 id={titleId}>
          <span className="validation-progress-step">
            {step}/{stageOrder.length}단계
          </span>
          {stageCopy[current.stage]}
        </h3>
        <span aria-hidden="true" className="validation-progress-percent">
          {percent}%
        </span>
      </div>
      <progress
        aria-labelledby={titleId}
        aria-valuetext={`${percent}%, ${detail}`}
        max={100}
        value={percent}
      />
      <p className="validation-progress-detail">{detail}</p>
    </section>
  )
}
