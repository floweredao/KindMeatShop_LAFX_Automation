import { ChevronDown, CircleCheck, CircleMinus } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import type {
  DesktopCompletedValidationResult,
  DesktopFileFailure,
  DesktopHistorySource,
  DesktopOpenSourceFileRequest,
} from "../../electron/contracts.ts"
import { labelDisplayName, labelFolderName } from "../label-exceptions.ts"
import {
  groupProblems,
  type ProblemGroup,
  problemGroup,
  problemGroupCopy,
  shortFailureReason,
} from "../result-groups.ts"
import { InlineAlert } from "./Feedback.tsx"
import { failureReasonLabel } from "./FileResultList.tsx"
import { NoticeList } from "./NoticeList.tsx"
import { ProblemGroupMark } from "./ProblemGroupMark.tsx"

export type ResultFilter =
  | { readonly kind: "all" | "done" | "excluded" | "problem" }
  | { readonly group: ProblemGroup; readonly kind: "group" }

export type ResultRowActions = {
  readonly inventoryAvailable?: boolean
  readonly onCorrect?: (relativePath: string) => void
  readonly onOpenSource?: (request: DesktopOpenSourceFileRequest) => Promise<string | null>
  readonly onRetry?: () => void
}

type Row =
  | {
      readonly failure: DesktopFileFailure
      readonly kind: "problem"
      readonly relativePath: string
    }
  | { readonly kind: "done"; readonly relativePath: string; readonly source?: DesktopHistorySource }
  | { readonly kind: "excluded"; readonly relativePath: string }

const historySourceLabels: Readonly<Record<DesktopHistorySource["source"], string>> = {
  adoption: "저장된 기준 번호로 고쳤어요",
  embedded: "라벨에 있던 번호를 확인해 고쳤어요",
  external: "직원이 넣은 번호로 고쳤어요",
  xlsx: "관리대장 번호로 고쳤어요",
}

function rowsOf(result: DesktopCompletedValidationResult): readonly Row[] {
  const sources = new Map(result.historySources.map((item) => [item.relativePath, item]))
  return [
    ...groupProblems(result.failedFiles).flatMap(({ files }) =>
      files.map(
        (failure): Row => ({ failure, kind: "problem", relativePath: failure.relativePath }),
      ),
    ),
    ...result.modifiedFiles.map((relativePath): Row => {
      const source = sources.get(relativePath)
      return source === undefined
        ? { kind: "done", relativePath }
        : { kind: "done", relativePath, source }
    }),
    ...(result.excludedLabelPaths ?? []).map(
      (relativePath): Row => ({ kind: "excluded", relativePath }),
    ),
  ]
}

function matches(row: Row, filter: ResultFilter): boolean {
  switch (filter.kind) {
    case "all":
      return true
    case "group":
      return row.kind === "problem" && problemGroup(row.failure) === filter.group
    default:
      return row.kind === filter.kind
  }
}

function RowStatus({ row }: { readonly row: Row }) {
  if (row.kind === "problem") {
    const group = problemGroup(row.failure)
    return (
      <span className="result-row-status" data-group={group}>
        <ProblemGroupMark group={group} size="small" />
        {problemGroupCopy[group].status}
      </span>
    )
  }
  return row.kind === "done" ? (
    <span className="result-row-status" data-tone="ok">
      <CircleCheck aria-hidden="true" />
      완료
    </span>
  ) : (
    <span className="result-row-status" data-tone="info">
      <CircleMinus aria-hidden="true" />
      예외 라벨
    </span>
  )
}

function rowSummary(row: Row): string {
  if (row.kind === "problem") return shortFailureReason(row.failure)
  if (row.kind === "excluded") return "이번 작업과 소비기한 경고에서 뺐어요"
  return row.source === undefined ? "고쳤어요" : historySourceLabels[row.source.source]
}

function RowAction({
  actions,
  onFeedback,
  row,
}: {
  readonly actions: ResultRowActions
  readonly onFeedback: (message: string | null) => void
  readonly row: Row
}) {
  if (row.kind !== "problem") return null
  const name = labelDisplayName(row.relativePath)
  const open = (request: DesktopOpenSourceFileRequest) => {
    if (actions.onOpenSource === undefined) return
    onFeedback(null)
    void actions.onOpenSource(request).then(onFeedback)
  }
  const openLabel =
    actions.onOpenSource === undefined ? null : (
      <button
        aria-label={`${name} 라벨 열기`}
        className="secondary-button"
        onClick={() => open({ kind: "label", relativePath: row.relativePath })}
        type="button"
      >
        라벨 열기
      </button>
    )
  switch (problemGroup(row.failure)) {
    case "new_number":
      return actions.inventoryAvailable === true && actions.onOpenSource !== undefined ? (
        <button
          aria-label={`${name} 관리대장 열기`}
          className="secondary-button"
          onClick={() => open({ kind: "inventory" })}
          type="button"
        >
          관리대장 열기
        </button>
      ) : (
        openLabel
      )
    case "check_number":
      return actions.onCorrect === undefined ? (
        openLabel
      ) : (
        <button
          aria-label={`${name} 번호 바꾸기`}
          className="secondary-button"
          onClick={() => actions.onCorrect?.(row.relativePath)}
          type="button"
        >
          번호 바꾸기
        </button>
      )
    case "retry_lookup":
      return actions.onRetry === undefined ? null : (
        <button
          aria-label={`${name} 다시 돌리기`}
          className="secondary-button"
          onClick={actions.onRetry}
          type="button"
        >
          다시 돌리기
        </button>
      )
    case "check_file":
      return openLabel
  }
}

function RowDetails({ row }: { readonly row: Row }) {
  const folder = labelFolderName(row.relativePath)
  return (
    <dl className="result-row-details">
      {folder === null ? null : (
        <div>
          <dt>폴더</dt>
          <dd>{folder}</dd>
        </div>
      )}
      {row.kind === "problem" ? (
        <>
          {row.failure.historyNumber === undefined ? null : (
            <div>
              <dt>지금 번호</dt>
              <dd>
                <code>{row.failure.historyNumber}</code>
              </dd>
            </div>
          )}
          <div>
            <dt>이유</dt>
            <dd>{failureReasonLabel(row.failure)}</dd>
          </div>
          <div>
            <dt>할 일</dt>
            <dd>{problemGroupCopy[problemGroup(row.failure)].todo}</dd>
          </div>
        </>
      ) : row.kind === "done" ? (
        <>
          {row.source?.replacedManualHistoryNumber === undefined ? null : (
            <div>
              <dt>바꾼 번호</dt>
              <dd>
                직원이 넣은 <code>{row.source.replacedManualHistoryNumber}</code>보다 최신 번호가
                있어 바꿨어요
              </dd>
            </div>
          )}
          <div>
            <dt>결과</dt>
            <dd>날짜와 이력번호를 같은 파일에 고쳤어요. 바로 인쇄해도 돼요.</dd>
          </div>
        </>
      ) : (
        <div>
          <dt>결과</dt>
          <dd>예외 라벨이라 파일을 그대로 뒀어요. 파일은 옮기거나 지우지 않았어요.</dd>
        </div>
      )}
    </dl>
  )
}

const filterLabels = {
  all: "전체",
  done: "완료",
  excluded: "예외 라벨",
  problem: "확인 필요",
} as const

type ResultDetailsDialogProps = ResultRowActions & {
  readonly initialFilter: ResultFilter
  readonly onClose: () => void
  readonly result: DesktopCompletedValidationResult
}

export function ResultDetailsDialog({
  initialFilter,
  onClose,
  result,
  ...actions
}: ResultDetailsDialogProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [filter, setFilter] = useState<ResultFilter>(initialFilter)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const rows = rowsOf(result)
  const visible = rows.filter((row) => matches(row, filter))
  const counts = {
    all: rows.length,
    done: rows.filter((row) => row.kind === "done").length,
    excluded: rows.filter((row) => row.kind === "excluded").length,
    problem: rows.filter((row) => row.kind === "problem").length,
  }

  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null || dialog.open) return
    if (typeof dialog.showModal === "function") dialog.showModal()
    else dialog.setAttribute("open", "")
  }, [])

  return (
    <dialog
      aria-labelledby={titleId}
      className="result-details-dialog result-ledger-dialog"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      ref={dialogRef}
    >
      <header className="result-details-header">
        <div>
          <h2 id={titleId}>전체 내역</h2>
          <p>고른 상태의 라벨만 보여요. 줄을 누르면 자세한 내용이 나와요.</p>
        </div>
        <button className="secondary-button" onClick={onClose} type="button">
          닫기
        </button>
      </header>
      <div className="result-details-content">
        <fieldset className="result-filter">
          <legend className="sr-only">상태로 거르기</legend>
          {(["all", "problem", "done", "excluded"] as const).flatMap((kind) => [
            <button
              aria-pressed={filter.kind === kind}
              className="result-filter-chip"
              key={kind}
              onClick={() => setFilter({ kind })}
              type="button"
            >
              {filterLabels[kind]} <strong>{counts[kind]}</strong>
            </button>,
            ...(kind === "problem"
              ? groupProblems(result.failedFiles).map(({ files, group }) => (
                  <button
                    aria-pressed={filter.kind === "group" && filter.group === group}
                    className="result-filter-chip"
                    key={group}
                    onClick={() => setFilter({ group, kind: "group" })}
                    type="button"
                  >
                    {problemGroupCopy[group].title} <strong>{files.length}</strong>
                  </button>
                ))
              : []),
          ])}
        </fieldset>
        {feedback === null ? null : <InlineAlert tone="error">{feedback}</InlineAlert>}
        {filter.kind === "all" && result.replacementList.length > 0 ? (
          <div className="notice-grid">
            <NoticeList
              emptyMessage="바꿔야 할 이력번호가 없습니다"
              items={result.replacementList}
              loading={false}
              title="교체할 이력번호"
            />
          </div>
        ) : null}
        {visible.length === 0 ? (
          <p className="result-ledger-empty">이 상태의 라벨이 없어요.</p>
        ) : (
          <ul aria-label="라벨별 결과" className="result-ledger">
            {visible.map((row) => {
              const open = expanded === row.relativePath
              const detailsId = `${titleId}-${row.relativePath}`
              return (
                <li data-open={open} data-kind={row.kind} key={`${row.kind}:${row.relativePath}`}>
                  <div className="result-row">
                    <button
                      aria-controls={detailsId}
                      aria-expanded={open}
                      className="result-row-toggle"
                      onClick={() => setExpanded(open ? null : row.relativePath)}
                      type="button"
                    >
                      <span className="result-row-name">{labelDisplayName(row.relativePath)}</span>
                      <RowStatus row={row} />
                      <span className="result-row-summary">{rowSummary(row)}</span>
                      <ChevronDown aria-hidden="true" className="result-row-chevron" />
                    </button>
                    <span className="result-row-action">
                      <RowAction actions={actions} onFeedback={setFeedback} row={row} />
                    </span>
                  </div>
                  {open ? (
                    <div className="result-row-panel" id={detailsId}>
                      <RowDetails row={row} />
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </dialog>
  )
}
