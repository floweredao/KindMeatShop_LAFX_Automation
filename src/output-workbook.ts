import { createHash } from "node:crypto"
import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { z } from "zod"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import { EXPIRY_STATUS } from "./expiry-policy.ts"
import {
  createLabelDataWorkbookBytes,
  type LabelWorkbookRecord,
} from "./output-workbook-document.ts"
import {
  acquireWorkbookTransaction,
  inspectWorkbookOutputEntry,
  isRealDirectoryOrMissing,
} from "./output-workbook-safety.ts"
import { canonicalizePotentialPath, pathIsWithin } from "./patched-label-path-safety.ts"
import { maximumWorkbookBytes } from "./xlsx-reader.ts"

export const LABEL_DATA_FILE_NAME = "KindMeat_Label_Data.xlsx"

const OutputDirectorySchema = z.string().trim().min(1).brand("OutputDirectory")
const SessionIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,64}$/u)
  .brand("SessionId")

export type { LabelWorkbookRecord } from "./output-workbook-document.ts"

export type WriteLabelDataWorkbookInput = {
  readonly beforePublicationVerification?: (temporaryPath: string) => Promise<void>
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
  let transactionRootPath: string
  try {
    transactionRootPath = await canonicalizePotentialPath(rootPath)
  } catch {
    return { ok: false, error: { kind: "output_failed" } }
  }
  const transaction = await acquireWorkbookTransaction(transactionRootPath)
  const reportedCurrentPath = join(rootPath, LABEL_DATA_FILE_NAME)
  const reportedArchivedPath = join(
    rootPath,
    "archive",
    `KindMeat_Label_Data.${sessionId.data}.xlsx`,
  )
  const currentPath = join(transactionRootPath, LABEL_DATA_FILE_NAME)
  const archiveDirectory = join(transactionRootPath, "archive")
  const archivedPath = join(archiveDirectory, `KindMeat_Label_Data.${sessionId.data}.xlsx`)
  const temporaryPath = join(
    transactionRootPath,
    `.${LABEL_DATA_FILE_NAME}.${sessionId.data}.tmp.xlsx`,
  )
  let temporaryCreated = false
  let previousArchived = false

  try {
    await mkdir(transactionRootPath, { recursive: true })
    const canonicalRootPath = await canonicalizePotentialPath(transactionRootPath)
    const canonicalArchiveDirectory = await canonicalizePotentialPath(archiveDirectory)
    if (
      !pathIsWithin(canonicalRootPath, canonicalArchiveDirectory) ||
      !(await isRealDirectoryOrMissing(archiveDirectory))
    ) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    const currentEntry = await inspectWorkbookOutputEntry(currentPath)
    const temporaryEntry = await inspectWorkbookOutputEntry(temporaryPath)
    const archiveEntry = await inspectWorkbookOutputEntry(archivedPath)
    if (
      currentEntry === "other" ||
      temporaryEntry !== "missing" ||
      (currentEntry === "file" && archiveEntry !== "missing")
    ) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    const currentExists = currentEntry === "file"

    const workbookBytes = await createLabelDataWorkbookBytes(input.records)
    const expectedSha256 = createHash("sha256").update(workbookBytes).digest("hex")
    temporaryCreated = true
    await writeFile(temporaryPath, workbookBytes, { flag: "wx" })
    await input.beforePublicationVerification?.(temporaryPath)
    const temporaryRead = await readRegularFileWithinLimit(temporaryPath, maximumWorkbookBytes)
    if (!temporaryRead.ok) {
      return { ok: false, error: { kind: "output_failed" } }
    }
    const sha256 = createHash("sha256").update(temporaryRead.bytes).digest("hex")
    if (sha256 !== expectedSha256) {
      return { ok: false, error: { kind: "output_failed" } }
    }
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
    const publishedRead = await readRegularFileWithinLimit(currentPath, maximumWorkbookBytes)
    const publishedSha256 = publishedRead.ok
      ? createHash("sha256").update(publishedRead.bytes).digest("hex")
      : null
    if (publishedSha256 !== expectedSha256) {
      try {
        await rm(currentPath, { force: true })
        if (previousArchived) {
          await rename(archivedPath, currentPath)
          previousArchived = false
        }
      } catch {
        return {
          ok: false,
          error: { kind: "rollback_failed", recoveryPath: archivedPath },
        }
      }
      return { ok: false, error: { kind: "output_failed" } }
    }

    return {
      ok: true,
      archivedPath: previousArchived ? reportedArchivedPath : null,
      currentPath: reportedCurrentPath,
      recordCount: input.records.length,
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
    transaction.release()
  }
}
