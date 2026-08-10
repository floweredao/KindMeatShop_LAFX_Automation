import { createHash } from "node:crypto"
import { lstat, mkdir, readFile, rename, rm } from "node:fs/promises"
import { join, resolve } from "node:path"
import type { Temporal } from "@js-temporal/polyfill"
import ExcelJS from "exceljs"
import { z } from "zod"
import type { ExpiryDecision } from "./expiry-policy.ts"
import { EXPIRY_STATUS } from "./expiry-policy.ts"
import type { LabelMatch } from "./label-matching.ts"

export const LABEL_DATA_FILE_NAME = "KindMeat_Label_Data.xlsx"

const OutputDirectorySchema = z.string().trim().min(1).brand("OutputDirectory")
const SessionIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/u)
  .brand("SessionId")

export type LabelWorkbookRecord = {
  readonly expiry: ExpiryDecision
  readonly manufacturingDate: Temporal.PlainDate
  readonly match: LabelMatch
  readonly slaughterStartDate: Temporal.PlainDate
}

export type WriteLabelDataWorkbookInput = {
  readonly outputDirectory: string
  readonly records: readonly LabelWorkbookRecord[]
  readonly sessionId: string
}

export type LabelDataWorkbookError =
  | { readonly kind: "invalid_output_path" }
  | { readonly kind: "invalid_session_id" }
  | { readonly kind: "no_records" }
  | { readonly kind: "duplicate_label_path"; readonly relativePath: string }
  | { readonly kind: "forbidden_record"; readonly relativePath: string }
  | { readonly kind: "output_failed" }
  | { readonly kind: "rollback_failed"; readonly recoveryPath: string }

export type LabelDataWorkbookResult =
  | {
      readonly ok: true
      readonly archivedPath: string | null
      readonly currentPath: string
      readonly recordCount: number
      readonly sha256: string
    }
  | { readonly ok: false; readonly error: LabelDataWorkbookError }

function formatLabelDate(date: Temporal.PlainDate): string {
  return `${date.year.toString().padStart(4, "0")}.${date.month
    .toString()
    .padStart(2, "0")}.${date.day.toString().padStart(2, "0")}`
}

type OutputEntryState = "file" | "missing" | "other"

async function inspectOutputEntry(path: string): Promise<OutputEntryState> {
  try {
    const entry = await lstat(path)
    return entry.isFile() ? "file" : "other"
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return "missing"
    }
    throw error
  }
}

export async function writeLabelDataWorkbook(
  input: WriteLabelDataWorkbookInput,
): Promise<LabelDataWorkbookResult> {
  const outputDirectory = OutputDirectorySchema.safeParse(input.outputDirectory)
  if (!outputDirectory.success) {
    return { ok: false, error: { kind: "invalid_output_path" } }
  }
  const sessionId = SessionIdSchema.safeParse(input.sessionId)
  if (!sessionId.success) {
    return { ok: false, error: { kind: "invalid_session_id" } }
  }
  if (input.records.length === 0) {
    return { ok: false, error: { kind: "no_records" } }
  }

  const labelPaths = new Set<string>()
  for (const record of input.records) {
    const relativePath = record.match.label.relativePath
    if (labelPaths.has(relativePath)) {
      return { ok: false, error: { kind: "duplicate_label_path", relativePath } }
    }
    labelPaths.add(relativePath)
    if (record.expiry.status === EXPIRY_STATUS.forbidden) {
      return { ok: false, error: { kind: "forbidden_record", relativePath } }
    }
  }

  const rootPath = resolve(outputDirectory.data)
  const currentPath = join(rootPath, LABEL_DATA_FILE_NAME)
  const archiveDirectory = join(rootPath, "archive")
  const archivedPath = join(archiveDirectory, `KindMeat_Label_Data.${sessionId.data}.xlsx`)
  const temporaryPath = join(rootPath, `.${LABEL_DATA_FILE_NAME}.${sessionId.data}.tmp.xlsx`)
  let temporaryCreated = false
  let previousArchived = false

  try {
    await mkdir(rootPath, { recursive: true })
    const currentEntry = await inspectOutputEntry(currentPath)
    const temporaryEntry = await inspectOutputEntry(temporaryPath)
    const archiveEntry = await inspectOutputEntry(archivedPath)
    if (
      currentEntry === "other" ||
      temporaryEntry !== "missing" ||
      (currentEntry === "file" && archiveEntry !== "missing")
    ) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    const currentExists = currentEntry === "file"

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
    const records = input.records.toSorted((left, right) =>
      left.match.label.relativePath.localeCompare(right.match.label.relativePath, "ko-KR"),
    )
    for (const record of records) {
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

    temporaryCreated = true
    await workbook.xlsx.writeFile(temporaryPath)
    const temporaryBytes = await readFile(temporaryPath)
    const sha256 = createHash("sha256").update(temporaryBytes).digest("hex")
    if (currentExists) {
      await mkdir(archiveDirectory, { recursive: true })
      await rename(currentPath, archivedPath)
      previousArchived = true
    }

    try {
      await rename(temporaryPath, currentPath)
      temporaryCreated = false
    } catch (error) {
      if (previousArchived) {
        try {
          await rename(archivedPath, currentPath)
          previousArchived = false
        } catch {
          return {
            ok: false,
            error: { kind: "rollback_failed", recoveryPath: archivedPath },
          }
        }
      }
      if (error instanceof Error) {
        return { ok: false, error: { kind: "output_failed" } }
      }
      throw error
    }

    return {
      ok: true,
      archivedPath: previousArchived ? archivedPath : null,
      currentPath,
      recordCount: records.length,
      sha256,
    }
  } catch (error) {
    if (error instanceof Error) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    throw error
  } finally {
    if (temporaryCreated) {
      await rm(temporaryPath, { force: true })
    }
  }
}
