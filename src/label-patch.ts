import type { Temporal } from "@js-temporal/polyfill"
import type { LabelFile } from "./label-inventory.ts"

export type LabelPatchValues =
  | {
      readonly kind: "dates"
      readonly manufacturingDate: Temporal.PlainDate
      readonly practicalExpiry: Temporal.PlainDate
    }
  | {
      readonly historyNumber: string
      readonly kind: "history_and_dates"
      readonly manufacturingDate: Temporal.PlainDate
      readonly practicalExpiry: Temporal.PlainDate
    }

export type LabelPatch = {
  readonly label: LabelFile
  readonly values: LabelPatchValues
}
