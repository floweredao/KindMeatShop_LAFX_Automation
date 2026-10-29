import { CircleAlert, FileMinus2 } from "lucide-react"
import type { DesktopLabelListResult } from "../../electron/contracts.ts"

export type ExclusionLabelListState = DesktopLabelListResult | { readonly kind: "idle" | "loading" }

type ExclusionLabelListProps = {
  readonly disabled?: boolean
  readonly excludedRelativePaths: readonly string[]
  readonly onChoose: () => void
  readonly onRemove: (relativePath: string) => void
  readonly state: ExclusionLabelListState
}

export function ExclusionLabelList({
  disabled = false,
  excludedRelativePaths,
  onChoose,
  onRemove,
  state,
}: ExclusionLabelListProps) {
  return (
    <section
      className="settings-section exclusion-label-list"
      aria-labelledby="exclusion-label-title"
    >
      <header className="settings-section-header">
        <h2 id="exclusion-label-title">예외 라벨</h2>
        <p>
          직접 예외 처리한 라벨이에요. 작업과 소비기한 경고에서 빠지고, 파일은 그대로 둬요. 전체
          라벨 수정 화면의 라벨 목록에서도 바로 예외 처리할 수 있어요.
        </p>
      </header>

      <div className="settings-panel">
        <div className="settings-row">
          <FileMinus2 aria-hidden="true" className="settings-row-icon" />
          <span className="settings-row-text">
            <strong>직접 예외 처리한 라벨 {excludedRelativePaths.length}개</strong>
          </span>
          <button
            className="secondary-button"
            disabled={disabled || state.kind === "loading" || state.kind === "idle"}
            onClick={onChoose}
            type="button"
          >
            예외 처리할 라벨 고르기
          </button>
        </div>

        {state.kind === "idle" ? (
          <p className="settings-message">설정에서 원본 라벨 폴더를 먼저 선택하세요.</p>
        ) : null}
        {state.kind === "loading" ? (
          <p className="settings-message" role="status">
            원본 라벨 목록을 불러오고 있습니다.
          </p>
        ) : null}
        {state.kind === "unavailable" ? (
          <p className="settings-message" data-tone="error" role="alert">
            <CircleAlert aria-hidden="true" />
            {state.message}
          </p>
        ) : null}
        {state.kind === "loaded" && excludedRelativePaths.length === 0 ? (
          <p className="settings-message">직접 예외 처리한 라벨이 없어요.</p>
        ) : null}
        {excludedRelativePaths.length > 0 ? (
          <ul
            aria-label="예외 라벨 목록"
            className="settings-list"
            data-scroll-owner="bounded-exception-list"
          >
            {excludedRelativePaths.map((relativePath) => (
              <li className="settings-row" key={relativePath}>
                <span className="settings-row-text">
                  <strong className="settings-path">{relativePath}</strong>
                  <small>
                    {state.kind === "loaded" && !state.relativePaths.includes(relativePath)
                      ? "폴더에서 찾을 수 없음 · 예외 라벨"
                      : "직접 예외 처리"}
                  </small>
                </span>
                <button
                  aria-label={`${relativePath} 예외 해제`}
                  className="secondary-button"
                  disabled={disabled}
                  onClick={() => onRemove(relativePath)}
                  type="button"
                >
                  예외 해제
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  )
}
