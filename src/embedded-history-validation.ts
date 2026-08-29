import { createHash } from "node:crypto"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import type { HistoryNumber } from "./inventory-table.ts"
import { type LabelFile, maximumLabelFileBytes } from "./label-inventory.ts"
import { locateLafxHistoryNumber } from "./lafx-editable-fields.ts"

export type EmbeddedHistoryValidationResult =
  | {
      readonly histories: readonly {
        readonly historyNumber: HistoryNumber
        readonly label: LabelFile
      }[]
      readonly invalidLabels: readonly LabelFile[]
      readonly ok: true
    }
  | {
      readonly error: { readonly kind: "source_changed" }
      readonly ok: false
    }

export async function validateEmbeddedHistories(
  labels: readonly LabelFile[],
): Promise<EmbeddedHistoryValidationResult> {
  const histories: { historyNumber: HistoryNumber; label: LabelFile }[] = []
  const invalidLabels: LabelFile[] = []
  for (const label of labels) {
    const source = await readRegularFileWithinLimit(label.absolutePath, maximumLabelFileBytes)
    if (!source.ok) {
      return { ok: false, error: { kind: "source_changed" } }
    }
    const bytes = source.bytes
    if (createHash("sha256").update(bytes).digest("hex") !== label.sha256) {
      return { ok: false, error: { kind: "source_changed" } }
    }
    const historyNumber = locateLafxHistoryNumber(bytes)
    if (historyNumber === null) {
      invalidLabels.push(label)
      continue
    }
    histories.push({ historyNumber, label })
  }
  return { histories, invalidLabels, ok: true }
}
