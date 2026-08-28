import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import type { HistoryNumber } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"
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
    let bytes: Buffer
    try {
      bytes = await readFile(label.absolutePath)
    } catch {
      return { ok: false, error: { kind: "source_changed" } }
    }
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
