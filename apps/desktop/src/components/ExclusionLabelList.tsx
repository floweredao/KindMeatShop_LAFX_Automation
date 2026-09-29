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
        <h2 id="exclusion-label-title">예외 파일 등록</h2>
        <p>예외 파일 선택 창에서 고른 라벨만 아래에 표시합니다.</p>
      </header>

      <div className="settings-panel">
        <div className="settings-row">
          <FileMinus2 aria-hidden="true" className="settings-row-icon" />
          <span className="settings-row-text">
            <strong>수정에서 제외할 파일 {excludedRelativePaths.length}개</strong>
          </span>
          <button
            className="secondary-button"
            disabled={disabled || state.kind === "loading" || state.kind === "idle"}
            onClick={onChoose}
            type="button"
          >
            예외 파일 선택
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
          <p className="settings-message">선택한 예외 파일이 없습니다.</p>
        ) : null}
        {excludedRelativePaths.length > 0 ? (
          <ul
            aria-label="예외 파일 목록"
            className="settings-list"
            data-scroll-owner="bounded-exception-list"
          >
            {excludedRelativePaths.map((relativePath) => (
              <li className="settings-row" key={relativePath}>
                <span className="settings-row-text">
                  <strong className="settings-path">{relativePath}</strong>
                  <small>
                    {state.kind === "loaded" && !state.relativePaths.includes(relativePath)
                      ? "원본에서 찾을 수 없음 · 저장된 예외"
                      : "저장된 자동 수정 제외"}
                  </small>
                </span>
                <button
                  aria-label={`${relativePath} 선택 해제`}
                  className="secondary-button"
                  disabled={disabled}
                  onClick={() => onRemove(relativePath)}
                  type="button"
                >
                  선택 해제
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  )
}
