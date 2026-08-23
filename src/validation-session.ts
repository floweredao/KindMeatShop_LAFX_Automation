import type { Temporal } from "@js-temporal/polyfill"
import { validateDateOnlyHistoryNumbers } from "./date-only-history-validation.ts"
import { classifyExpiry } from "./expiry-policy.ts"
import type { LabelFolderError } from "./label-inventory.ts"
import { scanLabelFolder } from "./label-inventory.ts"
import type { LabelMatch, LabelMatchError } from "./label-matching.ts"
import type { LabelPatch } from "./label-patch.ts"
import { isColdStorageLabelPath, LABEL_DATE_POLICY } from "./label-processing-policy.ts"
import type {
  MeatWatchBlockedReason,
  MeatWatchGateway,
  MeatWatchLookupError,
} from "./meatwatch-gateway.ts"
import type { PatchedLabelOutputError, PatchedLabelOutputResult } from "./patched-label-output.ts"
import { PATCHED_LABEL_OUTPUT_KIND, writePatchedLabelDirectory } from "./patched-label-output.ts"
import { labelInventoriesMatch, readFileSha256 } from "./source-integrity.ts"
import {
  lookupSlaughterPeriods,
  readStandardLabelData,
  type StandardLabelMatches,
} from "./validation-data.ts"
import type {
  DateOnlyLabel,
  ValidationFileFailure,
  ValidationNotice,
  ValidationSelection,
} from "./validation-plan.ts"
import {
  createDateOnlyPatch,
  createReplacementNotice,
  selectValidationLabels,
} from "./validation-plan.ts"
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

function uniqueMatchesBySourceRow(matches: readonly LabelMatch[]): readonly LabelMatch[] {
  const unique = new Map<number, LabelMatch>()
  for (const match of matches) {
    if (!unique.has(match.inventory.sourceRow)) {
      unique.set(match.inventory.sourceRow, match)
    }
  }
  return [...unique.values()]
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
  if (standardLabels.length > 0) {
    const standardData = await readStandardLabelData(input.inventoryWorkbook, standardLabels)
    if (!standardData.ok) {
      return { ok: false, error: standardData.error }
    }
    inventoryHash = standardData.inventoryHash
    matching = standardData.matching
  }

  const patches: LabelPatch[] = []
  const dateOnlyPatchCandidates: LabelPatch[] = []
  const dateOnlyLabels: DateOnlyLabel[] = []
  for (const label of coldLabels) {
    dateOnlyPatchCandidates.push(
      createDateOnlyPatch(label, input.manufacturingDate, LABEL_DATE_POLICY.cold),
    )
    dateOnlyLabels.push({
      kind: "cold_storage",
      partName: label.partName,
      relativePath: label.relativePath,
    })
  }
  const selectedByPath = new Map(selected.labels.map((label) => [label.relativePath, label]))
  for (const skipped of matching.skippedLabels) {
    const label = selectedByPath.get(skipped.relativePath)
    if (label !== undefined) {
      dateOnlyPatchCandidates.push(
        createDateOnlyPatch(label, input.manufacturingDate, LABEL_DATE_POLICY.standard),
      )
      dateOnlyLabels.push(skipped)
    }
  }
  for (const label of matching.unmatchedLabels) {
    dateOnlyPatchCandidates.push(
      createDateOnlyPatch(label, input.manufacturingDate, LABEL_DATE_POLICY.standard),
    )
    dateOnlyLabels.push({
      kind: "not_in_inventory",
      partName: label.partName,
      relativePath: label.relativePath,
    })
  }

  const dateOnlyLabelFiles = dateOnlyLabels.flatMap((dateOnlyLabel) => {
    const label = selectedByPath.get(dateOnlyLabel.relativePath)
    return label === undefined ? [] : [label]
  })
  const dateOnlyHistory = await validateDateOnlyHistoryNumbers(dateOnlyLabelFiles)
  if (!dateOnlyHistory.ok) {
    return { ok: false, error: { kind: "source_changed", source: "labels" } }
  }
  const failedFiles: ValidationFileFailure[] = dateOnlyHistory.invalidRelativePaths.map(
    (relativePath) => ({ reason: "invalid_history_number", relativePath }),
  )
  const lookup = await lookupSlaughterPeriods(
    [
      ...matching.matches.map((match) => match.inventory.historyNumber),
      ...dateOnlyHistory.histories.map((history) => history.historyNumber),
    ],
    dependencies.meatWatch,
  )
  if (!lookup.ok) {
    return { ok: false, error: lookup.error }
  }

  const rejectedDateOnlyPaths = new Set(dateOnlyHistory.invalidRelativePaths)
  for (const history of dateOnlyHistory.histories) {
    if (lookup.unknownHistoryNumbers.has(String(history.historyNumber))) {
      rejectedDateOnlyPaths.add(history.relativePath)
      failedFiles.push({
        reason: "history_number_not_registered",
        relativePath: history.relativePath,
      })
    }
  }
  patches.push(
    ...dateOnlyPatchCandidates.filter(
      (patch) => !rejectedDateOnlyPaths.has(patch.label.relativePath),
    ),
  )
  const acceptedDateOnlyLabels = dateOnlyLabels.filter(
    (label) => !rejectedDateOnlyPaths.has(label.relativePath),
  )

  const replacementList: ValidationNotice[] = []
  let normalCount = 0
  for (const representative of uniqueMatchesBySourceRow(matching.matches)) {
    const historyNumber = String(representative.inventory.historyNumber)
    const relatedMatches = matching.matches.filter(
      (match) => match.inventory.sourceRow === representative.inventory.sourceRow,
    )
    if (lookup.unknownHistoryNumbers.has(historyNumber)) {
      for (const match of relatedMatches) {
        failedFiles.push({
          reason: "history_number_not_registered",
          relativePath: match.label.relativePath,
        })
      }
      continue
    }
    const slaughterPeriod = lookup.periods.get(historyNumber)
    if (slaughterPeriod === undefined) {
      return {
        ok: false,
        error: {
          cause: { kind: "malformed_response" },
          historyNumber,
          kind: "meatwatch_lookup_failed",
        },
      }
    }
    const decision = classifyExpiry({
      manufacturingDate: input.manufacturingDate,
      slaughterStartDate: slaughterPeriod.startDate,
    })
    const notice = createReplacementNotice({ ...representative.inventory, historyNumber }, decision)
    if (notice === null) {
      normalCount += 1
    } else {
      replacementList.push(notice)
    }
    for (const match of relatedMatches) {
      if (!decision.writable) {
        failedFiles.push({
          reason: "maximum_expiry_too_close",
          relativePath: match.label.relativePath,
        })
        continue
      }
      patches.push({
        label: match.label,
        values: {
          historyNumber,
          kind: "history_and_dates",
          manufacturingDate: input.manufacturingDate,
          practicalExpiry: decision.practicalExpiry,
        },
      })
    }
  }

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
    labels: selected.labels,
    outputDate: input.manufacturingDate,
    outputDirectory: input.outputDirectory,
    outputKind:
      selection.kind === "individual"
        ? PATCHED_LABEL_OUTPUT_KIND.individual
        : PATCHED_LABEL_OUTPUT_KIND.bulk,
    patches,
    sessionId: input.sessionId,
    sourceRootPath: initialScan.rootPath,
  })
  if (!output.ok) {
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
