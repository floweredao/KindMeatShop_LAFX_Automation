import { BadgeCheck, CircleX } from "lucide-react"
import { useId } from "react"
import type { DesktopFileFailure, DesktopHistorySource } from "../../electron/contracts.ts"
import { StatusBadge } from "./Status.tsx"

const historySourceLabels: Readonly<Record<DesktopHistorySource["source"], string>> = {
  adoption: "DB 기준·정정 번호",
  embedded: "라벨 번호 검증",
  external: "직원이 넣은 번호 반영",
  xlsx: "XLSX 확인",
}

const failureReasonLabels: Readonly<Record<DesktopFileFailure["reason"], string>> = {
  ambiguous_slaughter_dates:
    "이력번호 후보들의 도축일이 같거나 겹쳐 최신 번호를 고를 수 없어 수정하지 않았습니다",
  editable_fields_not_unique: "수정할 날짜·이력번호 위치를 하나씩 확인할 수 없습니다",
  history_lookup_failed: "이력 조회에서 이 번호의 정보를 받지 못해 수정하지 않았습니다",
  history_number_not_registered: "MeatWatch에 등록되지 않은 이력번호입니다",
  history_number_other_product:
    "라벨에 손으로 넣은 이력번호가 관리대장에서 다른 상품의 번호라 수정하지 않았습니다",
  invalid_history_number: "라벨에서 이력번호 칸을 찾지 못했거나 번호 형식이 맞지 않습니다",
  invalid_source: "지원되는 LAFX 구조로 확인할 수 없습니다",
  label_content_changed:
    "날짜·이력번호 말고 다른 문구·배치·그림이 바뀐 라벨이라 수정하지 않았습니다. 설정의 '새 라벨·디자인 변경 등록'에서 등록하면 다음부터 수정합니다",
  label_deleted: "라벨 폴더에서 지워진 파일이라 다시 만들지 않았습니다",
  label_history_scope_changed: "이전 수정 기록과 라벨 구조가 달라 수정하지 않았습니다",
  label_not_registered:
    "처음 등록한 뒤 새로 넣은 라벨이라 수정하지 않았습니다. 설정의 '새 라벨·디자인 변경 등록'에서 등록하면 다음부터 수정합니다",
  label_read_only: "읽기 전용 파일이라 수정하지 않았습니다",
  label_species_conflict: "라벨의 소·돼지 구분과 이력번호의 축종이 달라 수정하지 않았습니다",
  manufacturing_before_slaughter: "가공일이 도축일보다 빨라 이 파일을 수정하지 않았습니다",
  maximum_expiry_too_close:
    "이 이력번호의 고기는 도축일이 오래돼 새 소비기한을 만들 수 없습니다. 새 이력번호가 필요합니다",
  post_edit_validation_failed: "수정 후 안전 검사를 통과하지 못했습니다",
  printed_duration_missing: "라벨에 인쇄된 소비기한 기간이 없습니다",
  printed_duration_malformed: "라벨에 인쇄된 소비기한 기간을 해석할 수 없습니다",
  printed_duration_conflict: "라벨에 인쇄된 소비기한 기간이 서로 다릅니다",
  value_too_long: "기록할 값이 라벨 필드 길이를 넘습니다",
}

export function failureReasonLabel(file: DesktopFileFailure): string {
  if (file.reason === "history_number_not_registered") {
    return file.provider === "mtrace_domestic"
      ? "Mtrace에 등록되지 않은 이력번호입니다"
      : "MeatWatch에 등록되지 않은 이력번호입니다"
  }
  const reason = failureReasonLabels[file.reason]
  const numbered =
    file.historyNumber === undefined ? reason : `${reason} (이력번호 ${file.historyNumber})`
  return file.historySource === "embedded" &&
    (file.reason === "maximum_expiry_too_close" || file.reason === "manufacturing_before_slaughter")
    ? `${numbered}. 관리대장에서 이 상품을 찾지 못해 라벨에 적힌 번호로 계산했습니다. 설정의 상품 연결을 확인하세요`
    : numbered
}

export function FailureReason({ reason }: { readonly reason: string }) {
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

export type FailureGroup = {
  readonly files: readonly DesktopFileFailure[]
  readonly reason: string
}

/** Same reason text, ignoring the per-label history number, is one group; larger groups first. */
export function groupFailures(files: readonly DesktopFileFailure[]): readonly FailureGroup[] {
  const groups = new Map<string, DesktopFileFailure[]>()
  for (const file of files) {
    const { historyNumber: _historyNumber, ...withoutNumber } = file
    const reason = failureReasonLabel(withoutNumber)
    const group = groups.get(reason)
    if (group === undefined) groups.set(reason, [file])
    else group.push(file)
  }
  return [...groups]
    .map(([reason, grouped]) => ({ reason, files: grouped }))
    .sort((left, right) => right.files.length - left.files.length)
}

/** One row per failure reason: a single label keeps its own row, repeated reasons fold up. */
export function FailureGroupList({
  failedFiles,
  maximumGroups,
}: {
  readonly failedFiles: readonly DesktopFileFailure[]
  readonly maximumGroups?: number
}) {
  const groups = groupFailures(failedFiles)
  return (
    <>
      <ul className="failure-group-list">
        {groups.slice(0, maximumGroups).map((group) => {
          const [only] = group.files
          if (group.files.length === 1 && only !== undefined)
            return (
              <li key={group.reason}>
                <span className="file-result-path">{only.relativePath}</span>
                <small className="file-result-reason">
                  <FailureReason reason={failureReasonLabel(only)} />
                </small>
              </li>
            )
          return (
            <li key={group.reason}>
              <details className="disclosure failure-group">
                <summary>
                  <span className="disclosure-title">
                    <FailureReason reason={group.reason} />
                    <span className="failure-group-count"> · {group.files.length}개</span>
                  </span>
                </summary>
                <ul>
                  {group.files.map((file) => (
                    <li key={file.relativePath}>
                      <span className="file-result-path">{file.relativePath}</span>
                      {file.historyNumber === undefined ? null : (
                        <small className="file-result-reason">이력번호 {file.historyNumber}</small>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          )
        })}
      </ul>
      {maximumGroups !== undefined && groups.length > maximumGroups ? (
        <small>외 {groups.length - maximumGroups}가지 원인은 상세 보기에서 확인하세요.</small>
      ) : null}
    </>
  )
}

const periodEndLabels = {
  day_before: "가공일을 첫날로 셈",
  same_day: "가공 다음 날부터 셈",
} as const

function expiryRuleNote(rule: NonNullable<DesktopHistorySource["expiryRule"]>): string {
  return rule.note === "default_rule"
    ? `라벨 날짜로 기한 계산 방식을 알 수 없어 기본 방식(${periodEndLabels[rule.periodEnd]})으로 계산했습니다`
    : `등록된 기준 라벨의 기한 계산 방식(${periodEndLabels[rule.periodEnd]})을 따랐습니다. 지금 라벨 날짜의 방식과 다릅니다`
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
  const expiryRuleByPath = new Map(
    historySources.flatMap((item) =>
      item.expiryRule === undefined ? [] : [[item.relativePath, item.expiryRule] as const],
    ),
  )
  const replacedByPath = new Map(
    historySources.flatMap((item) =>
      item.replacedManualHistoryNumber === undefined
        ? []
        : [[item.relativePath, item.replacedManualHistoryNumber] as const],
    ),
  )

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
                const replaced = replacedByPath.get(file)
                const expiryRule = expiryRuleByPath.get(file)
                return (
                  <li key={file}>
                    <span className="file-result-path">{file}</span>
                    <StatusBadge tone={source === undefined ? "warning" : "ready"}>
                      {source === undefined ? "검증 출처 확인 필요" : historySourceLabels[source]}
                    </StatusBadge>
                    {replaced === undefined ? null : (
                      <small className="file-result-reason">
                        직원이 넣은 이력번호 {replaced}보다 최신 번호가 있어 바꿨습니다
                      </small>
                    )}
                    {expiryRule === undefined ? null : (
                      <small className="file-result-reason">{expiryRuleNote(expiryRule)}</small>
                    )}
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
            <FailureGroupList failedFiles={failedFiles} />
          )}
        </section>
      </div>
    </section>
  )
}
