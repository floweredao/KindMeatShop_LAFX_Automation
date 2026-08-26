import { access } from "node:fs/promises"
import type { Temporal } from "@js-temporal/polyfill"
import type { LabelFolderError } from "./label-inventory.ts"
import { scanLabelFolder } from "./label-inventory.ts"
import type { LabelMatchError } from "./label-matching.ts"
import { isColdStorageLabelPath } from "./label-processing-policy.ts"
import type {
  MeatWatchBlockedReason,
  MeatWatchGateway,
  MeatWatchLookupError,
} from "./meatwatch-gateway.ts"
import type { PatchedLabelOutputError, PatchedLabelOutputResult } from "./patched-label-output.ts"
import { PATCHED_LABEL_OUTPUT_KIND, writePatchedLabelDirectory } from "./patched-label-output.ts"
import { labelInventoriesMatch, readFileSha256 } from "./source-integrity.ts"
import { readStandardLabelData, type StandardLabelMatches } from "./validation-data.ts"
import { createValidationPatchPlan } from "./validation-patch-planning.ts"
import type {
  DateOnlyLabel,
  ValidationFileFailure,
  ValidationNotice,
  ValidationSelection,
} from "./validation-plan.ts"
import { selectValidationLabels } from "./validation-plan.ts"
import type { InventoryWorkbookError } from "./xlsx-reader.ts"

export type {
  DateOnlyLabel,
  ValidationFileFailure,
  ValidationNotice,
  ValidationSelection,
} from "./validation-plan.ts"

export type ValidationSessionInput = {
  readonly archiveDirectory?: string
  readonly inventoryWorkbook: string
  readonly labelFolder: string
  readonly manufacturingDate: Temporal.PlainDate
  readonly outputDirectory: string
  readonly selection?: ValidationSelection
  readonly sessionId: string
}

export type ValidationSessionDependencies = {
  readonly beforePublicationSourceVerification?: () => Promise<void>
  readonly meatWatch: MeatWatchGateway
}

export type ValidationSessionError =
  | { readonly kind: "meatwatch_blocked"; readonly reason: MeatWatchBlockedReason }
  | { readonly cause: InventoryWorkbookError; readonly kind: "inventory_workbook_failed" }
  | { readonly cause: LabelFolderError; readonly kind: "label_folder_failed" }
  | { readonly cause: LabelMatchError; readonly kind: "label_matching_failed" }
  | { readonly kind: "excluded_label_not_in_folder" }
  | { readonly kind: "individual_label_not_in_folder" }
  | { readonly kind: "label_inventory_changed" }
  | {
      readonly cause: MeatWatchLookupError
      readonly historyNumber: string
      readonly kind: "meatwatch_lookup_failed"
    }
  | { readonly kind: "source_changed"; readonly source: "inventory_workbook" | "labels" }
  | { readonly cause: PatchedLabelOutputError; readonly kind: "output_failed" }

type SuccessfulPatchedLabelOutput = Extract<PatchedLabelOutputResult, { readonly ok: true }>

export type ValidationSessionResult =
  | {
      readonly dateOnlyLabels: readonly DateOnlyLabel[]
      readonly failedFiles: readonly ValidationFileFailure[]
      readonly modifiedFiles: readonly string[]
      readonly normalCount: number
      readonly ok: true
      readonly output: SuccessfulPatchedLabelOutput | null
      readonly replacementList: readonly ValidationNotice[]
    }
  | { readonly ok: false; readonly error: ValidationSessionError }

async function inventoryWorkbookExists(path: string): Promise<boolean> {
  if (path.trim() === "") {
    return false
  }
  try {
    await access(path)
    return true
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
    ) {
      return false
    }
    throw error
  }
}

export async function runValidationSession(
  input: ValidationSessionInput,
  dependencies: ValidationSessionDependencies,
): Promise<ValidationSessionResult> {
  const initialScan = await scanLabelFolder(input.labelFolder)
  if (!initialScan.ok) {
    return { ok: false, error: { cause: initialScan.error, kind: "label_folder_failed" } }
  }
  const selection = input.selection ?? { excludedRelativePaths: [], kind: "bulk" }
  const selected = selectValidationLabels(initialScan.labels, selection)
  if (!selected.ok) {
    return { ok: false, error: { kind: selected.reason } }
  }
  const coldLabels = selected.labels.filter((label) =>
    isColdStorageLabelPath(initialScan.rootPath, label.relativePath),
  )
  const standardLabels = selected.labels.filter(
    (label) => !isColdStorageLabelPath(initialScan.rootPath, label.relativePath),
  )
  let inventoryHash: string | null = null
  let matching: StandardLabelMatches = {
    matches: [],
    ok: true,
    skippedLabels: [],
    unmatchedLabels: [],
  }
  const labelsForInventory =
    standardLabels.length > 0 || (await inventoryWorkbookExists(input.inventoryWorkbook))
      ? selected.labels
      : []
  if (labelsForInventory.length > 0) {
    const standardData = await readStandardLabelData(input.inventoryWorkbook, labelsForInventory)
    if (!standardData.ok) {
      return { ok: false, error: standardData.error }
    }
    inventoryHash = standardData.inventoryHash
    matching = standardData.matching
  }

  const plan = await createValidationPatchPlan({
    coldLabels,
    manufacturingDate: input.manufacturingDate,
    matching,
    meatWatch: dependencies.meatWatch,
    selectedLabels: selected.labels,
  })
  if (!plan.ok) {
    return plan
  }
  const { acceptedDateOnlyLabels, failedFiles, normalCount, patches, replacementList } = plan

  if (inventoryHash !== null && (await readFileSha256(input.inventoryWorkbook)) !== inventoryHash) {
    return { ok: false, error: { kind: "source_changed", source: "inventory_workbook" } }
  }
  const currentScan = await scanLabelFolder(input.labelFolder)
  if (!currentScan.ok) {
    return { ok: false, error: { kind: "source_changed", source: "labels" } }
  }
  const currentSelected = selectValidationLabels(currentScan.labels, selection)
  if (!currentSelected.ok) {
    return currentSelected.reason === "label_inventory_changed"
      ? { ok: false, error: { kind: "label_inventory_changed" } }
      : { ok: false, error: { kind: "source_changed", source: "labels" } }
  }
  if (!labelInventoriesMatch(selected.labels, currentSelected.labels)) {
    return { ok: false, error: { kind: "source_changed", source: "labels" } }
  }

  if (patches.length === 0) {
    return {
      dateOnlyLabels: acceptedDateOnlyLabels,
      failedFiles,
      modifiedFiles: [],
      normalCount,
      ok: true,
      output: null,
      replacementList,
    }
  }
  const output = await writePatchedLabelDirectory({
    ...(input.archiveDirectory === undefined ? {} : { archiveDirectory: input.archiveDirectory }),
    ...(dependencies.beforePublicationSourceVerification === undefined
      ? {}
      : { beforeSourceVerification: dependencies.beforePublicationSourceVerification }),
    labels: selected.labels,
    outputDate: input.manufacturingDate,
    outputDirectory: input.outputDirectory,
    outputKind:
      selection.kind === "individual"
        ? PATCHED_LABEL_OUTPUT_KIND.individual
        : PATCHED_LABEL_OUTPUT_KIND.bulk,
    patches,
    sessionId: input.sessionId,
    sourceSnapshot: {
      ...(inventoryHash === null
        ? {}
        : { inventoryWorkbook: { path: input.inventoryWorkbook, sha256: inventoryHash } }),
      labels: initialScan.labels,
    },
    sourceRootPath: initialScan.rootPath,
  })
  if (!output.ok) {
    if (output.error.kind === "source_changed") {
      return {
        ok: false,
        error: {
          kind: "source_changed",
          source: "source" in output.error ? output.error.source : "labels",
        },
      }
    }
    return { ok: false, error: { cause: output.error, kind: "output_failed" } }
  }
  const outputFailedPaths = new Set(output.failedFiles.map((failure) => failure.relativePath))
  return {
    dateOnlyLabels: acceptedDateOnlyLabels.filter(
      (label) => !outputFailedPaths.has(label.relativePath),
    ),
    failedFiles: [...failedFiles, ...output.failedFiles],
    modifiedFiles: output.modifiedFiles,
    normalCount,
    ok: true,
    output,
    replacementList,
  }
}
