import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import type { HistoryNumber } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"
import { locateLafxHistoryNumber } from "./lafx-editable-fields.ts"

export type DateOnlyHistoryValidationResult =
  | {
      readonly histories: readonly {
        readonly historyNumber: HistoryNumber
        readonly relativePath: string
      }[]
      readonly invalidRelativePaths: readonly string[]
      readonly ok: true
    }
  | {
      readonly error: { readonly kind: "source_changed" }
      readonly ok: false
    }

export async function validateDateOnlyHistoryNumbers(
  labels: readonly LabelFile[],
): Promise<DateOnlyHistoryValidationResult> {
  const histories: {
    historyNumber: HistoryNumber
    relativePath: string
  }[] = []
  const invalidRelativePaths: string[] = []
  for (const label of labels) {
    let bytes: Buffer
    try {
      bytes = await readFile(label.absolutePath)
    } catch (error) {
      if (error instanceof Error) {
        return { ok: false, error: { kind: "source_changed" } }
      }
      throw error
    }
    if (createHash("sha256").update(bytes).digest("hex") !== label.sha256) {
      return { ok: false, error: { kind: "source_changed" } }
    }
    const historyNumber = locateLafxHistoryNumber(bytes)
    if (historyNumber === null) {
      invalidRelativePaths.push(label.relativePath)
      continue
    }
    histories.push({ historyNumber, relativePath: label.relativePath })
  }
  return { histories, invalidRelativePaths, ok: true }
}
