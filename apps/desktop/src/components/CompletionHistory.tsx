import { Trash2 } from "lucide-react"
import { useState } from "react"
import type { DesktopCompletionHistoryEntry } from "../../electron/contracts.ts"
import { formatDisplayPath } from "../display-path.ts"
import { ClearHistoryDialog } from "./ClearHistoryDialog.tsx"
import { CompletedResults } from "./CompletedResults.tsx"
import { InlineAlert } from "./Feedback.tsx"
import { StatusBadge } from "./Status.tsx"

type CompletionHistoryProps = {
  readonly clearDisabled: boolean
  readonly entries: readonly DesktopCompletionHistoryEntry[]
  readonly error: string | null
  readonly onClear: () => Promise<void>
  readonly onOpenOutput: (entryId: string) => void
}

export function CompletionHistory({
  clearDisabled,
  entries,
  error,
  onClear,
  onOpenOutput,
}: CompletionHistoryProps) {
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [details, setDetails] = useState<DesktopCompletionHistoryEntry | null>(null)

  const renderEntry = (entry: DesktopCompletionHistoryEntry, index: number) => (
    <li key={entry.id}>
      <article>
        <header>
          <strong>{entry.mode === "bulk" ? "전체 라벨 수정" : "개별 라벨 수정"}</strong>
          {index === 0 ? (
            <StatusBadge
              tone={
                entry.result.editedCount === 0 && entry.result.outputPath === null
                  ? "forbidden"
                  : entry.result.replacementList.length > 0
                    ? "warning"
                    : "ready"
              }
            >
              최근 작업
            </StatusBadge>
          ) : null}
          <time dateTime={entry.completedAt}>
            {new Date(entry.completedAt).toLocaleString("ko-KR")}
          </time>
        </header>
        <p className="completion-history-counts">
          수정 {entry.result.editedCount} · 검증 실패 {entry.result.failedFiles.length} · 수동 제외{" "}
          {entry.result.excludedLabelPaths?.length ?? "기록 없음"}
        </p>
        {entry.result.outputPath === null ? (
          <p className="completion-history-note">수정한 라벨 없음</p>
        ) : (
          <p className="completion-history-path">{formatDisplayPath(entry.result.outputPath)}</p>
        )}
        <div className="completion-history-actions">
          <button className="secondary-button" type="button" onClick={() => setDetails(entry)}>
            작업 상세 보기
          </button>
          {entry.result.outputPath === null ? null : (
            <button
              className="secondary-button"
              onClick={() => onOpenOutput(entry.id)}
              type="button"
            >
              라벨 폴더 열기
            </button>
          )}
        </div>
      </article>
    </li>
  )

  return (
    <section aria-labelledby="completion-history-title" className="completion-history panel">
      <header className="work-summary-header panel-header">
        <div className="completion-history-heading">
          <h2 id="completion-history-title" tabIndex={-1}>
            완료 내역
          </h2>
          <small className="completion-history-count">총 {entries.length}건</small>
        </div>
        {entries.length === 0 ? null : (
          <button
            className="secondary-button destructive-trigger"
            disabled={clearDisabled}
            onClick={() => setConfirming(true)}
            type="button"
          >
            <Trash2 aria-hidden="true" />
            완료 내역 초기화
          </button>
        )}
      </header>
      {error === null ? null : (
        <InlineAlert tone="error">
          <strong>완료 내역 확인 필요</strong>
          <p>{error}</p>
        </InlineAlert>
      )}
      {entries.length === 0 ? (
        <p className="completion-history-empty">저장된 완료 내역이 없습니다.</p>
      ) : (
        <>
          <ol className="completion-history-list">{entries.slice(0, 1).map(renderEntry)}</ol>
          {entries.length > 1 ? (
            <details className="disclosure completion-history-older">
              <summary>
                <span className="disclosure-title">이전 내역 {entries.length - 1}건</span>
                <span className="disclosure-summary-detail">
                  작업 당시의 기록입니다. 같은 폴더의 파일은 이후 수정으로 달라질 수 있습니다.
                </span>
              </summary>
              <ol className="completion-history-list" start={2}>
                {entries.slice(1).map((entry, index) => renderEntry(entry, index + 1))}
              </ol>
            </details>
          ) : null}
        </>
      )}
      {details === null ? null : (
        <CompletedResults
          key={details.id}
          result={details.result}
          detailsOnly
          onClose={() => setDetails(null)}
        />
      )}
      {confirming ? (
        <ClearHistoryDialog
          count={entries.length}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setPending(true)
            void onClear()
              .then(() => setConfirming(false))
              .catch(() => setConfirming(false))
              .finally(() => setPending(false))
          }}
          pending={pending}
        />
      ) : null}
    </section>
  )
}
