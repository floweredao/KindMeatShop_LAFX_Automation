import { CircleX, FileSpreadsheet, Tag } from "lucide-react"
import type { DesktopFileFailure, DesktopHistorySource } from "../../electron/contracts.ts"

const failureReasonLabels: Readonly<Record<DesktopFileFailure["reason"], string>> = {
  editable_fields_not_unique: "수정할 날짜·이력번호 위치를 하나씩 확인할 수 없습니다",
  history_lookup_failed: "외부 이력 조회에 실패해 이 파일을 수정하지 않았습니다",
  history_number_not_registered: "MeatWatch에 등록되지 않은 이력번호입니다",
  invalid_history_number: "라벨의 이력번호 제목과 숫자 값을 확인하세요",
  invalid_source: "지원되는 LAFX 구조로 확인할 수 없습니다",
  manufacturing_before_slaughter: "가공일이 도축일보다 빨라 이 파일을 수정하지 않았습니다",
  maximum_expiry_too_close: "최대 소비기한 7일 전의 미래 날짜를 만들 수 없습니다",
  post_edit_validation_failed: "수정 후 안전 검사를 통과하지 못했습니다",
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
  const sourceByPath = new Map(historySources.map((item) => [item.relativePath, item.source]))
  const xlsxFiles = modifiedFiles.filter((file) => sourceByPath.get(file) === "xlsx")
  const embeddedFiles = modifiedFiles.filter((file) => sourceByPath.get(file) === "embedded")

  return (
    <section className="file-result-ledger" aria-labelledby="file-result-title">
      <header>
        <h2 id="file-result-title">이번 작업 파일 내역</h2>
        <p>
          API 검증과 도축일 계산을 통과한 파일은 출력 폴더에 만들었고,{" "}
          <span className="semantic-nowrap">수정 제외</span> 파일은 만들지 않았습니다.
        </p>
      </header>
      <div className="file-result-columns">
        <section data-tone="success">
          <h3>
            <FileSpreadsheet aria-hidden="true" />
            XLSX 이력번호 사용 <strong>{xlsxFiles.length}</strong>
          </h3>
          {xlsxFiles.length === 0 ? (
            <p>XLSX 이력번호를 사용한 파일이 없습니다.</p>
          ) : (
            <ul>
              {xlsxFiles.map((file) => (
                <li key={file}>{file}</li>
              ))}
            </ul>
          )}
        </section>
        <section data-tone="info">
          <h3>
            <Tag aria-hidden="true" />
            라벨 기존 번호 사용 <strong>{embeddedFiles.length}</strong>
          </h3>
          {embeddedFiles.length === 0 ? (
            <p>라벨 기존 번호를 사용한 파일이 없습니다.</p>
          ) : (
            <ul>
              {embeddedFiles.map((file) => (
                <li key={file}>{file}</li>
              ))}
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
                  <span>{file.relativePath}</span>
                  <small>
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
