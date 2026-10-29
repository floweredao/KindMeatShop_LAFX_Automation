import type { DesktopFileFailure } from "../electron/contracts.ts"

export type ProblemGroup = "new_number" | "check_number" | "retry_lookup" | "check_file"

export const problemGroupOrder: readonly ProblemGroup[] = [
  "new_number",
  "check_number",
  "retry_lookup",
  "check_file",
]

const groupByReason = {
  ambiguous_slaughter_dates: "check_number",
  editable_fields_not_unique: "check_file",
  history_lookup_failed: "retry_lookup",
  history_number_not_registered: "check_number",
  history_number_other_product: "check_number",
  invalid_history_number: "check_number",
  invalid_source: "check_file",
  label_content_changed: "check_file",
  label_deleted: "check_file",
  label_history_scope_changed: "check_number",
  label_not_registered: "check_file",
  label_read_only: "check_file",
  label_species_conflict: "check_number",
  manufacturing_before_slaughter: "new_number",
  maximum_expiry_too_close: "new_number",
  post_edit_validation_failed: "check_file",
  printed_duration_conflict: "check_file",
  printed_duration_malformed: "check_file",
  printed_duration_missing: "check_file",
  value_too_long: "check_file",
} as const satisfies Record<DesktopFileFailure["reason"], ProblemGroup>

const shortReasons = {
  ambiguous_slaughter_dates: "후보 번호들의 도축일이 같아 하나를 고를 수 없어요",
  editable_fields_not_unique: "날짜·이력번호 칸을 하나로 찾지 못했어요",
  history_lookup_failed: "이력 조회에서 답이 안 왔어요",
  history_number_not_registered: "이력 조회에 등록되지 않은 번호예요",
  history_number_other_product: "손으로 넣은 번호가 다른 상품 번호예요",
  invalid_history_number: "이력번호 칸이나 번호 형식을 읽지 못했어요",
  invalid_source: "파일을 열 수 없어요",
  label_content_changed: "파일을 읽거나 날짜·번호 칸을 찾지 못했어요",
  label_deleted: "폴더에서 지워진 라벨이에요",
  label_history_scope_changed: "이전 수정 기록과 라벨 구조가 달라요",
  label_not_registered: "새로 넣은 라벨이라 등록이 필요해요",
  label_read_only: "읽기 전용 파일이에요",
  label_species_conflict: "라벨의 소·돼지 구분과 이력번호 축종이 달라요",
  manufacturing_before_slaughter: "가공일이 도축일보다 빨라요",
  maximum_expiry_too_close: "도축일이 오래돼 소비기한을 못 만들어요",
  post_edit_validation_failed: "고친 뒤 안전 검사를 통과하지 못했어요",
  printed_duration_conflict: "라벨에 인쇄된 소비기한 기간이 서로 달라요",
  printed_duration_malformed: "라벨에 인쇄된 소비기한 기간을 읽지 못했어요",
  printed_duration_missing: "라벨에 인쇄된 소비기한 기간이 없어요",
  value_too_long: "넣을 값이 라벨 칸보다 길어요",
} as const satisfies Record<DesktopFileFailure["reason"], string>

export const problemGroupCopy = {
  new_number: {
    status: "새 번호 필요",
    summary:
      "고기가 오래돼서 이 번호로는 소비기한을 못 만들어요. 관리대장에 새 번호를 넣고 다시 돌려 주세요.",
    title: "새 이력번호 넣기",
    todo: "관리대장의 이 상품 줄에 새로 들어온 고기의 이력번호를 넣고 다시 돌리면 고쳐요.",
  },
  check_number: {
    status: "번호 확인",
    summary: "라벨에 넣은 이력번호가 다른 상품 번호이거나 소·돼지가 달라요. 번호를 확인해 주세요.",
    title: "이력번호 확인하기",
    todo: "라벨의 이력번호가 맞는지 보고, 틀리면 번호 바꾸기로 바른 번호를 넣어 주세요.",
  },
  retry_lookup: {
    status: "다시 조회",
    summary: "이력 조회에서 답이 안 왔어요. 잠시 뒤 다시 돌리면 돼요.",
    title: "이력 조회 다시 하기",
    todo: "잠시 뒤 다시 돌려 주세요. 계속 안 되면 설정에서 이력 조회 연결을 확인해 주세요.",
  },
  check_file: {
    status: "파일 확인",
    summary:
      "파일을 열거나 날짜·번호 칸을 찾지 못했어요. Label Artist에서 한 번 열고 저장해 주세요.",
    title: "라벨 파일 확인하기",
    todo: "Label Artist에서 라벨을 열어 날짜·이력번호 칸을 확인하고 저장한 뒤 다시 돌려 주세요.",
  },
} as const satisfies Record<
  ProblemGroup,
  {
    readonly status: string
    readonly summary: string
    readonly title: string
    readonly todo: string
  }
>

export function problemGroup(failure: DesktopFileFailure): ProblemGroup {
  return groupByReason[failure.reason]
}

function providerName(failure: DesktopFileFailure): string {
  return failure.provider === "mtrace_domestic" ? "Mtrace" : "MeatWatch"
}

export function shortFailureReason(failure: DesktopFileFailure): string {
  if (failure.reason === "history_lookup_failed")
    return `${providerName(failure)}에서 답이 안 왔어요`
  if (failure.reason === "history_number_not_registered")
    return `${providerName(failure)}에 등록되지 않은 번호예요`
  return shortReasons[failure.reason]
}

export function groupProblems(
  failures: readonly DesktopFileFailure[],
): readonly { readonly files: readonly DesktopFileFailure[]; readonly group: ProblemGroup }[] {
  return problemGroupOrder.flatMap((group) => {
    const files = failures.filter((failure) => problemGroup(failure) === group)
    return files.length === 0 ? [] : [{ files, group }]
  })
}
