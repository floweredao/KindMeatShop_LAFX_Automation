import type { Temporal } from "@js-temporal/polyfill"
import ExcelJS from "exceljs"
import type { ExpiryDecision } from "./expiry-policy.ts"
import { EXPIRY_STATUS } from "./expiry-policy.ts"
import type { LabelMatch } from "./label-matching.ts"

export type LabelWorkbookRecord = {
  readonly expiry: ExpiryDecision
  readonly manufacturingDate: Temporal.PlainDate
  readonly match: LabelMatch
  readonly slaughterStartDate: Temporal.PlainDate
}

function formatLabelDate(date: Temporal.PlainDate): string {
  return `${date.year.toString().padStart(4, "0")}.${date.month
    .toString()
    .padStart(2, "0")}.${date.day.toString().padStart(2, "0")}`
}

export async function createLabelDataWorkbookBytes(
  input: readonly LabelWorkbookRecord[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("라벨데이터")
  sheet.addRow([
    "라벨경로",
    "라벨파일명",
    "부위",
    "가공방식",
    "무게",
    "품목",
    "원산지",
    "이력번호",
    "가공년월일",
    "소비기한",
    "상태",
    "도축시작일",
    "최대소비기한",
    "원본SHA256",
  ])
  for (const record of input.toSorted((left, right) =>
    left.match.label.relativePath.localeCompare(right.match.label.relativePath, "ko-KR"),
  )) {
    sheet.addRow([
      record.match.label.relativePath,
      record.match.label.fileName,
      record.match.label.partName,
      record.match.label.processing ?? "",
      record.match.label.weight ?? "",
      String(record.match.inventory.category),
      String(record.match.inventory.origin),
      String(record.match.inventory.historyNumber),
      formatLabelDate(record.manufacturingDate),
      formatLabelDate(record.expiry.practicalExpiry),
      record.expiry.status === EXPIRY_STATUS.warning ? "경고" : "정상",
      formatLabelDate(record.slaughterStartDate),
      formatLabelDate(record.expiry.maximumExpiry),
      record.match.label.sha256,
    ])
  }
  sheet.views = [{ state: "frozen", ySplit: 1 }]
  sheet.autoFilter = { from: "A1", to: "N1" }
  sheet.columns = [
    { width: 42 },
    { width: 32 },
    { width: 18 },
    { width: 14 },
    { width: 10 },
    { width: 18 },
    { width: 14 },
    { width: 18 },
    { width: 14 },
    { width: 14 },
    { width: 10 },
    { width: 14 },
    { width: 14 },
    { width: 66 },
  ]
  return Buffer.from(await workbook.xlsx.writeBuffer())
}
