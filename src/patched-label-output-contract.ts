import type { Temporal } from "@js-temporal/polyfill"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelPatch } from "./label-patch.ts"
import type {
  PatchedLabelFileFailure,
  PatchedLabelPreparationError,
} from "./patched-label-preparation.ts"
import type { SourceSnapshot } from "./source-integrity.ts"

export const PATCHED_LABEL_DIRECTORY_NAME = "이력번호(라벨지)"
export const INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME = "이력번호(라벨지)_개별"

export const PATCHED_LABEL_OUTPUT_KIND = {
  bulk: "bulk",
  individual: "individual",
} as const

export type PatchedLabelOutputKind =
  (typeof PATCHED_LABEL_OUTPUT_KIND)[keyof typeof PATCHED_LABEL_OUTPUT_KIND]

export type WritePatchedLabelDirectoryInput = {
  readonly afterPublicationSwap?: (currentPath: string) => Promise<void>
  readonly archiveDirectory?: string
  readonly beforeSourceVerification?: () => Promise<void>
  readonly labels: readonly LabelFile[]
  readonly outputDate?: Temporal.PlainDate
  readonly outputDirectory: string
  readonly outputKind?: PatchedLabelOutputKind
  readonly patches: readonly LabelPatch[]
  readonly sessionId: string
  readonly sourceSnapshot?: SourceSnapshot
  readonly sourceRootPath: string
}

export type PatchedLabelOutputError =
  | { readonly kind: "invalid_output_path" }
  | { readonly kind: "invalid_session_id" }
  | PatchedLabelPreparationError
  | { readonly kind: "cross_volume_archive" }
  | { readonly kind: "source_changed"; readonly source: "inventory_workbook" | "labels" }
  | { readonly kind: "output_failed" }
  | { readonly kind: "recovery_failed"; readonly recoveryPath: string }
  | { readonly kind: "rollback_failed"; readonly recoveryPath: string }

export type PatchedLabelOutputResult =
  | {
      readonly archivedOutputs?: readonly {
        readonly fromPath: string
        readonly toPath: string
      }[]
      readonly archivedPath: string | null
      readonly archivedCount: number
      readonly copiedCount: number
      readonly currentPath: string | null
      readonly editedCount: number
      readonly failedFiles: readonly PatchedLabelFileFailure[]
      readonly modifiedFiles: readonly string[]
      readonly ok: true
    }
  | { readonly error: PatchedLabelOutputError; readonly ok: false }
