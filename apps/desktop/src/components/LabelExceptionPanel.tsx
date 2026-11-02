import { ChevronRight, CircleAlert, CircleCheck, CircleMinus } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import {
  formatMonthDay,
  formatMonthDayTime,
  type LabelExceptionRow,
  labelDisplayName,
  labelFolderName,
} from "../label-exceptions.ts"
import { InlineAlert } from "./Feedback.tsx"

type ExceptionRow = Extract<LabelExceptionRow, { readonly kind: "manual" }>

type LabelExceptionPanelProps = {
  readonly disabled: boolean
  readonly error: string | null
  readonly onExclude: (relativePath: string) => void
  readonly onKeepExcluded: (relativePath: string) => void
  readonly onRelease: (relativePath: string) => void
  readonly rows: readonly LabelExceptionRow[]
}

function LabelName({ relativePath }: { readonly relativePath: string }) {
  const folder = labelFolderName(relativePath)
  return (
    <span className="label-row-name">
      <strong>{labelDisplayName(relativePath)}</strong>
      {folder === null ? null : <small>{folder}</small>}
    </span>
  )
}

function LabelGroup({
  children,
  group,
  note,
  title,
}: {
  readonly children: ReactNode
  readonly group: "active" | "exception"
  readonly note: string
  readonly title: string
}) {
  const bodyId = useId()
  const [open, setOpen] = useState(false)
  return (
    <section aria-label={title} className="label-group" data-group={group} data-open={open}>
      <h3 className="label-group-heading">
        <button
          aria-controls={bodyId}
          aria-expanded={open}
          className="label-group-toggle"
          onClick={() => setOpen(!open)}
          type="button"
        >
          <ChevronRight aria-hidden="true" className="label-group-chevron" />
          <span>{title}</span>
          <small>{note}</small>
        </button>
      </h3>
      {open ? <div id={bodyId}>{children}</div> : null}
    </section>
  )
}

export function LabelExceptionPanel({
  disabled,
  error,
  onExclude,
  onKeepExcluded,
  onRelease,
  rows,
}: LabelExceptionPanelProps) {
  const titleId = useId()
  const searchId = useId()
  const [query, setQuery] = useState("")
  const active = rows.filter((row) => row.kind === "active")
  const exceptions = rows.filter((row): row is ExceptionRow => row.kind === "manual")
  const editedAgain = exceptions.filter((row) => row.editedAgain)
  const needle = query.normalize("NFKC").toLocaleLowerCase().trim()
  const shownActive = active.filter((row) =>
    row.relativePath.normalize("NFKC").toLocaleLowerCase().includes(needle),
  )

  return (
    <section aria-labelledby={titleId} className="label-exception-panel panel">
      <header className="panel-header label-exception-header">
        <div>
          <h2 id={titleId}>라벨 목록</h2>
          <p>
            쓰는 라벨 {active.length}개 · 예외 라벨 {exceptions.length}개. 예외 라벨은 작업과
            소비기한 경고에서 빠지고, 파일은 폴더에 그대로 있어요.
          </p>
        </div>
      </header>
      {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}
      {editedAgain.map((row) => (
        <InlineAlert key={`edited:${row.relativePath}`} tone="warning">
          <strong>예외 라벨 {labelDisplayName(row.relativePath)}을 최근에 고쳤어요</strong>
          <p>
            {row.modifiedAt === undefined ? "" : `${formatMonthDayTime(row.modifiedAt)}에 바뀜. `}
            다시 쓸까요? 다시 쓰면 이번 작업에 넣어요.
          </p>
          <span className="label-exception-prompt-actions">
            <button
              className="dialog-primary"
              disabled={disabled}
              onClick={() => onRelease(row.relativePath)}
              type="button"
            >
              다시 쓰기
            </button>
            <button
              className="secondary-button"
              disabled={disabled}
              onClick={() => onKeepExcluded(row.relativePath)}
              type="button"
            >
              예외 유지
            </button>
          </span>
        </InlineAlert>
      ))}
      <LabelGroup
        group="exception"
        note={`${exceptions.length}개 · 직접 예외 처리한 라벨`}
        title="예외 라벨"
      >
        {exceptions.length === 0 ? (
          <p className="label-group-empty">예외 라벨이 없어요.</p>
        ) : (
          <ul className="label-row-list">
            {exceptions.map((row) => (
              <li className="label-row" data-kind="manual" key={row.relativePath}>
                <CircleMinus aria-hidden="true" className="label-row-icon" />
                <LabelName relativePath={row.relativePath} />
                <small className="label-row-note">
                  {`직접 예외 처리 · ${formatMonthDay(row.registeredAt)}부터`}
                </small>
                <button
                  aria-label={`${labelDisplayName(row.relativePath)} 예외 해제`}
                  className="secondary-button"
                  disabled={disabled}
                  onClick={() => onRelease(row.relativePath)}
                  type="button"
                >
                  예외 해제
                </button>
              </li>
            ))}
          </ul>
        )}
      </LabelGroup>
      <LabelGroup
        group="active"
        note={`${active.length}개 · 이번 작업에서 고쳐요`}
        title="쓰는 라벨"
      >
        <label className="label-search" htmlFor={searchId}>
          <span>라벨 이름으로 찾기</span>
          <input
            id={searchId}
            onChange={(event) => setQuery(event.target.value)}
            type="search"
            value={query}
          />
        </label>
        {shownActive.length === 0 ? (
          <p className="label-group-empty">
            {active.length === 0 ? "쓰는 라벨이 없어요." : "찾는 이름의 라벨이 없어요."}
          </p>
        ) : (
          <ul className="label-row-list">
            {shownActive.map((row) => (
              <li className="label-row" data-kind="active" key={row.relativePath}>
                <CircleCheck aria-hidden="true" className="label-row-icon" />
                <LabelName relativePath={row.relativePath} />
                <span className="label-row-note" />
                <button
                  aria-label={`${labelDisplayName(row.relativePath)} 예외 처리`}
                  className="secondary-button"
                  disabled={disabled}
                  onClick={() => onExclude(row.relativePath)}
                  type="button"
                >
                  예외 처리
                </button>
              </li>
            ))}
          </ul>
        )}
      </LabelGroup>
      <p className="label-exception-footnote">
        <CircleAlert aria-hidden="true" />
        예외 라벨은 직접 예외 처리한 라벨만이에요. 저절로 예외가 되지 않고, '예외 해제'를 누르면
        다시 작업에 들어가요.
      </p>
    </section>
  )
}
