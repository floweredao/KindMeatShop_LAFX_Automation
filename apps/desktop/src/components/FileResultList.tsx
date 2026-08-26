import { CalendarDays, CircleCheck, CircleX } from "lucide-react"
import type { DesktopDateOnlyLabel, DesktopFileFailure } from "../../electron/contracts.ts"

const failureReasonLabels: Readonly<Record<DesktopFileFailure["reason"], string>> = {
  editable_fields_not_unique: "수정할 날짜·이력번호 위치를 하나씩 확인할 수 없습니다",
  history_lookup_failed: "외부 이력 조회에 실패해 이 파일을 수정하지 않았습니다",
  history_number_not_registered: "MeatWatch에 등록되지 않은 이력번호입니다",
  invalid_history_number: "라벨의 이력번호 제목과 숫자 값을 확인하세요",
  invalid_source: "지원되는 LAFX 구조로 확인할 수 없습니다",
  maximum_expiry_too_close: "최대 소비기한 7일 전의 미래 날짜를 만들 수 없습니다",
  post_edit_validation_failed: "수정 후 안전 검사를 통과하지 못했습니다",
  value_too_long: "기록할 값이 라벨 필드 길이를 넘습니다",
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
  readonly dateOnlyLabels: readonly DesktopDateOnlyLabel[]
  readonly failedFiles: readonly DesktopFileFailure[]
  readonly modifiedFiles: readonly string[]
}

const dateOnlyReasonLabels = {
  cold_storage: "냉장 라벨 · 날짜만 수정",
  missing_history_number: "이력번호 없음 · 날짜만 수정",
  not_in_inventory: "이력번호 XLSX에 없음 · 날짜만 수정",
} as const satisfies Readonly<Record<DesktopDateOnlyLabel["kind"], string>>

export function FileResultList({
  dateOnlyLabels,
  failedFiles,
  modifiedFiles,
}: FileResultListProps) {
  const dateOnlyPaths = new Set(dateOnlyLabels.map((label) => label.relativePath))
  const fullyModifiedFiles = modifiedFiles.filter((file) => !dateOnlyPaths.has(file))

  return (
    <section className="file-result-ledger" aria-labelledby="file-result-title">
      <header>
        <h2 id="file-result-title">이번 작업 파일 내역</h2>
        <p>
          수정 완료 및 날짜만 수정 파일은 출력 폴더에 만들었고,{" "}
          <span className="semantic-nowrap">수정 제외</span> 파일은 만들지 않았습니다.
        </p>
      </header>
      <div className="file-result-columns">
        <section data-tone="success">
          <h3>
            <CircleCheck aria-hidden="true" />
            이력번호·날짜 수정 완료 <strong>{fullyModifiedFiles.length}</strong>
          </h3>
          {fullyModifiedFiles.length === 0 ? (
            <p>이력번호와 날짜를 함께 수정한 파일이 없습니다.</p>
          ) : (
            <ul>
              {fullyModifiedFiles.map((file) => (
                <li key={file}>{file}</li>
              ))}
            </ul>
          )}
        </section>
        <section data-tone="info">
          <h3>
            <CalendarDays aria-hidden="true" />
            날짜만 수정 <strong>{dateOnlyLabels.length}</strong>
          </h3>
          {dateOnlyLabels.length === 0 ? (
            <p>날짜만 수정한 파일이 없습니다.</p>
          ) : (
            <ul>
              {dateOnlyLabels.map((label) => (
                <li key={label.relativePath}>
                  <span>{label.relativePath}</span>
                  <small>{dateOnlyReasonLabels[label.kind]}</small>
                </li>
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
                    <FailureReason reason={failureReasonLabels[file.reason]} />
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
