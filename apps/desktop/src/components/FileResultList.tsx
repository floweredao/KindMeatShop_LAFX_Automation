import { BadgeCheck, CircleX } from "lucide-react"
import { useId } from "react"
import type { DesktopFileFailure, DesktopHistorySource } from "../../electron/contracts.ts"
import { StatusBadge } from "./Status.tsx"

const historySourceLabels: Readonly<Record<DesktopHistorySource["source"], string>> = {
  adoption: "DB 기준·정정 번호",
  embedded: "라벨 번호 검증",
  external: "외부 수정 자동 반영",
  xlsx: "XLSX 확인",
}

const failureReasonLabels: Readonly<Record<DesktopFileFailure["reason"], string>> = {
  editable_fields_not_unique: "수정할 날짜·이력번호 위치를 하나씩 확인할 수 없습니다",
  history_lookup_failed: "외부 이력 조회에 실패해 이 파일을 수정하지 않았습니다",
  history_number_not_registered: "MeatWatch에 등록되지 않은 이력번호입니다",
  invalid_history_number: "라벨의 이력번호 제목과 숫자 값을 확인하세요",
  invalid_source: "지원되는 LAFX 구조로 확인할 수 없습니다",
  manufacturing_before_slaughter: "가공일이 도축일보다 빨라 이 파일을 수정하지 않았습니다",
  maximum_expiry_too_close: "최대 소비기한 7일 전의 미래 날짜를 만들 수 없습니다",
  post_edit_validation_failed: "수정 후 안전 검사를 통과하지 못했습니다",
  printed_duration_missing: "라벨에 인쇄된 소비기한 기간이 없습니다",
  printed_duration_malformed: "라벨에 인쇄된 소비기한 기간을 해석할 수 없습니다",
  printed_duration_conflict: "라벨에 인쇄된 소비기한 기간이 서로 다릅니다",
  value_too_long: "기록할 값이 라벨 필드 길이를 넘습니다",
}

function failureReasonLabel(file: DesktopFileFailure): string {
  if (file.reason === "history_number_not_registered") {
    return file.provider === "mtrace_domestic"
      ? "Mtrace에 등록되지 않은 이력번호입니다"
      : "MeatWatch에 등록되지 않은 이력번호입니다"
  }
  return failureReasonLabels[file.reason]
}

function FailureReason({ reason }: { readonly reason: string }) {
  const protectedEnding = [
    "확인할 수 없습니다",
    "수정하지 않았습니다",
    "기록할 수 없습니다",
    "만들 수 없습니다",
    "통과하지 못했습니다",
    "필드 길이를 넘습니다",
  ].find((ending) => reason.endsWith(ending))
  if (!protectedEnding) {
    return reason
  }
  return (
    <>
      {reason.slice(0, -protectedEnding.length)}
      <span className="semantic-nowrap">{protectedEnding}</span>
    </>
  )
}

type FileResultListProps = {
  readonly failedFiles: readonly DesktopFileFailure[]
  readonly historySources: readonly DesktopHistorySource[]
  readonly modifiedFiles: readonly string[]
}

export function FileResultList({
  failedFiles,
  historySources,
  modifiedFiles,
}: FileResultListProps) {
  const titleId = useId()
  const sourceByPath = new Map(historySources.map((item) => [item.relativePath, item.source]))

  return (
    <section className="file-result-ledger" aria-labelledby={titleId}>
      <header>
        <h2 id={titleId}>이번 작업 파일 내역</h2>
        <p>
          검증을 통과한 라벨만 같은 파일에 반영했습니다.{" "}
          <span className="semantic-nowrap">수정 제외</span> 파일은 이전 내용 그대로이며, 이번
          작업의 검증 완료 파일이 아닙니다.
        </p>
      </header>
      <div className="file-result-columns">
        <section data-tone="success">
          <h3>
            <BadgeCheck aria-hidden="true" />
            검증 완료 <strong>{modifiedFiles.length}</strong>
          </h3>
          {modifiedFiles.length === 0 ? (
            <p>검증을 마친 파일이 없습니다.</p>
          ) : (
            <ul>
              {modifiedFiles.map((file) => {
                const source = sourceByPath.get(file)
                return (
                  <li key={file}>
                    <span className="file-result-path">{file}</span>
                    <StatusBadge tone={source === undefined ? "warning" : "ready"}>
                      {source === undefined ? "검증 출처 확인 필요" : historySourceLabels[source]}
                    </StatusBadge>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
        <section data-tone="error">
          <h3>
            <CircleX aria-hidden="true" />
            수정 제외 <strong>{failedFiles.length}</strong>
          </h3>
          {failedFiles.length === 0 ? (
            <p>수정하지 못한 파일이 없습니다.</p>
          ) : (
            <ul>
              {failedFiles.map((file) => (
                <li key={file.relativePath}>
                  <span className="file-result-path">{file.relativePath}</span>
                  <small className="file-result-reason">
                    <FailureReason reason={failureReasonLabel(file)} />
                  </small>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  )
}
