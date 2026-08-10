import { CircleCheck, CircleX } from "lucide-react"
import type { DesktopFileFailure } from "../../electron/contracts.ts"

const failureReasonLabels: Readonly<Record<DesktopFileFailure["reason"], string>> = {
  editable_fields_not_unique: "수정할 날짜·이력번호 위치를 하나씩 확인할 수 없습니다",
  invalid_history_number: "이력번호를 안전하게 기록할 수 없습니다",
  invalid_source: "지원되는 LAFX 구조로 확인할 수 없습니다",
  maximum_expiry_too_close: "최대 소비기한 7일 전의 미래 날짜를 만들 수 없습니다",
  post_edit_validation_failed: "수정 후 안전 검사를 통과하지 못했습니다",
  value_too_long: "기록할 값이 라벨 필드 길이를 넘습니다",
}

function FailureReason({ reason }: { readonly reason: string }) {
  const protectedEnding = [
    "확인할 수 없습니다",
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
  readonly modifiedFiles: readonly string[]
}

export function FileResultList({ failedFiles, modifiedFiles }: FileResultListProps) {
  return (
    <section className="file-result-ledger" aria-labelledby="file-result-title">
      <header>
        <h2 id="file-result-title">이번 작업 파일 내역</h2>
        <p>원본은 그대로 두고 아래 파일만 출력 폴더에 만들었습니다.</p>
      </header>
      <div className="file-result-columns">
        <section data-tone="success">
          <h3>
            <CircleCheck aria-hidden="true" />
            수정 완료 <strong>{modifiedFiles.length}</strong>
          </h3>
          {modifiedFiles.length === 0 ? (
            <p>수정된 파일이 없습니다.</p>
          ) : (
            <ul>
              {modifiedFiles.map((file) => (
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
