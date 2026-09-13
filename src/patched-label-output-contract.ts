import type { Temporal } from "@js-temporal/polyfill"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelPatch } from "./label-patch.ts"
import type { DailyLabelPublication } from "./patched-label-daily.ts"
import type {
  PatchedLabelFileFailure,
  PatchedLabelPreparationError,
} from "./patched-label-preparation.ts"
import type { SourceSnapshot, SourceSnapshotVerification } from "./source-integrity.ts"

export const PATCHED_LABEL_DIRECTORY_NAME = "이력번호(라벨지)"
export const INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME = "이력번호(라벨지)_개별"

export const PATCHED_LABEL_OUTPUT_KIND = {
  bulk: "bulk",
  individual: "individual",
} as const

export type PatchedLabelOutputKind =
  (typeof PATCHED_LABEL_OUTPUT_KIND)[keyof typeof PATCHED_LABEL_OUTPUT_KIND]

export const OUTPUT_PHASE = {
  archived: "archived",
  prepared: "prepared",
  published: "published",
  rolledBack: "rolled_back",
} as const

export type OutputPhase = (typeof OUTPUT_PHASE)[keyof typeof OUTPUT_PHASE]

export type OutputPhaseEvent = {
  readonly workingPath?: string
  readonly archivedPath: string | null
  readonly currentPath: string
  readonly modifiedFiles: readonly string[]
  readonly phase: OutputPhase
}

export type OutputPhaseObserver = (event: OutputPhaseEvent) => Promise<void>

export function patchedLabelDirectoryBaseName(kind: PatchedLabelOutputKind): string {
  return kind === PATCHED_LABEL_OUTPUT_KIND.individual
    ? INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME
    : PATCHED_LABEL_DIRECTORY_NAME
}

export function patchedLabelDirectoryName(
  kind: PatchedLabelOutputKind,
  outputDate: Temporal.PlainDate | undefined,
): string {
  const baseName = patchedLabelDirectoryBaseName(kind)
  if (outputDate === undefined) {
    return baseName
  }
  const year = String(outputDate.year % 100).padStart(2, "0")
  const month = String(outputDate.month).padStart(2, "0")
  const day = String(outputDate.day).padStart(2, "0")
  return `${baseName}_${year}.${month}.${day}`
}

/**
 * Awaits a caller-supplied publication observer. The observer is an untrusted
 * boundary: its rejection is a modeled outcome that the publication protocol
 * turns into a block (before swap) or a rollback (after swap).
 */
export async function notifyOutputPhase(
  observer: OutputPhaseObserver | undefined,
  event: OutputPhaseEvent,
): Promise<boolean> {
  if (observer === undefined) {
    return true
  }
  try {
    await observer(event)
    return true
  } catch {
    return false
  }
}

export type WritePatchedLabelDirectoryInput = {
  readonly publication?: DailyLabelPublication
  /** Internal immutable-copy publication; still hash-verified before swap. */
  readonly unchangedRelativePaths?: readonly string[]
  readonly publishEmpty?: boolean
  readonly afterPublicationSwap?: (currentPath: string) => Promise<void>
  readonly archiveDirectory?: string
  readonly beforeSourceVerification?: () => Promise<void>
  readonly labels: readonly LabelFile[]
  readonly observeOutputPhase?: OutputPhaseObserver
  readonly outputDate?: Temporal.PlainDate
  readonly outputDirectory: string
  readonly outputKind?: PatchedLabelOutputKind
  readonly patches: readonly LabelPatch[]
  readonly sessionId: string
  readonly sourceSnapshot?: SourceSnapshot
  readonly sourceRootPath: string
  readonly verifyExternalSources?: () => Promise<SourceSnapshotVerification>
}

export type PatchedLabelOutputError =
  | { readonly kind: "invalid_output_path" }
  | { readonly kind: "invalid_session_id" }
  | PatchedLabelPreparationError
  | { readonly kind: "cross_volume_archive" }
  | { readonly kind: "source_changed"; readonly source: "inventory_workbook" | "labels" }
  | { readonly kind: "output_failed" }
  | { readonly kind: "publication_journal_failed"; readonly phase: OutputPhase }
  | { readonly kind: "recovery_failed"; readonly recoveryPath: string }
  | { readonly kind: "rollback_failed"; readonly recoveryPath: string }

export type PatchedLabelOutputResult =
  | {
      readonly workingPath?: string
      readonly readyFiles?: readonly string[]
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
