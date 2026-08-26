import { FileMinus2 } from "lucide-react"
import type { DesktopLabelListResult } from "../../electron/contracts.ts"

export type ExclusionLabelListState = DesktopLabelListResult | { readonly kind: "idle" | "loading" }

type ExclusionLabelListProps = {
  readonly disabled?: boolean
  readonly excludedRelativePaths: readonly string[]
  readonly onChoose: () => void
  readonly onToggle: (relativePath: string) => void
  readonly state: ExclusionLabelListState
}

export function ExclusionLabelList({
  disabled = false,
  excludedRelativePaths,
  onChoose,
  onToggle,
  state,
}: ExclusionLabelListProps) {
  const excludedPaths = new Set(excludedRelativePaths)
  return (
    <section className="exclusion-label-list" aria-labelledby="exclusion-label-title">
      <header>
        <span aria-hidden="true">
          <FileMinus2 />
        </span>
        <div>
          <h2 id="exclusion-label-title">예외 파일 등록</h2>
          <p>원본 라벨 폴더에서 이번 작업에 포함하지 않을 파일을 선택하세요.</p>
        </div>
        <div className="exclusion-header-actions">
          <strong>수정에서 제외할 파일 {excludedRelativePaths.length}개</strong>
          <button
            className="secondary-button"
            disabled={disabled || state.kind === "loading" || state.kind === "idle"}
            onClick={onChoose}
            type="button"
          >
            예외 파일 선택
          </button>
        </div>
      </header>

      {state.kind === "idle" ? (
        <p className="exclusion-list-message">설정에서 원본 라벨 폴더를 먼저 선택하세요.</p>
      ) : null}
      {state.kind === "loading" ? (
        <p className="exclusion-list-message" role="status">
          원본 라벨 목록을 불러오고 있습니다.
        </p>
      ) : null}
      {state.kind === "unavailable" ? (
        <p className="exclusion-list-message" role="alert">
          {state.message}
        </p>
      ) : null}
      {state.kind === "loaded" && state.relativePaths.length === 0 ? (
        <p className="exclusion-list-message">선택 가능한 라벨 파일이 없습니다.</p>
      ) : null}
      {state.kind === "loaded" && state.relativePaths.length > 0 ? (
        <ul aria-label="예외 파일 목록" data-scroll-owner="bounded-exception-list">
          {state.relativePaths.map((relativePath) => {
            const checked = excludedPaths.has(relativePath)
            return (
              <li key={relativePath}>
                <label>
                  <input
                    aria-label={`${relativePath} 제외`}
                    checked={checked}
                    disabled={disabled}
                    onChange={() => onToggle(relativePath)}
                    type="checkbox"
                  />
                  <span>{relativePath}</span>
                  <small>{checked ? "이번 작업에서 제외됨" : "수정 대상에 포함됨"}</small>
                </label>
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}
