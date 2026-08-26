import type { Temporal } from "@js-temporal/polyfill"
import { validateDateOnlyHistoryNumbers } from "./date-only-history-validation.ts"
import { classifyExpiry } from "./expiry-policy.ts"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelMatch } from "./label-matching.ts"
import type { LabelPatch } from "./label-patch.ts"
import { LABEL_DATE_POLICY } from "./label-processing-policy.ts"
import type { MeatWatchGateway } from "./meatwatch-gateway.ts"
import { lookupSlaughterPeriods, type StandardLabelMatches } from "./validation-data.ts"
import type { DateOnlyLabel, ValidationFileFailure, ValidationNotice } from "./validation-plan.ts"
import { createDateOnlyPatch, createReplacementNotice } from "./validation-plan.ts"
import type { ValidationSessionError } from "./validation-session.ts"

type ValidationPatchPlanInput = {
  readonly coldLabels: readonly LabelFile[]
  readonly manufacturingDate: Temporal.PlainDate
  readonly matching: StandardLabelMatches
  readonly meatWatch: MeatWatchGateway
  readonly selectedLabels: readonly LabelFile[]
}

type ValidationPatchPlanResult =
  | {
      readonly acceptedDateOnlyLabels: readonly DateOnlyLabel[]
      readonly failedFiles: readonly ValidationFileFailure[]
      readonly normalCount: number
      readonly ok: true
      readonly patches: readonly LabelPatch[]
      readonly replacementList: readonly ValidationNotice[]
    }
  | { readonly error: ValidationSessionError; readonly ok: false }

function uniqueMatchesBySourceRow(matches: readonly LabelMatch[]): readonly LabelMatch[] {
  const unique = new Map<number, LabelMatch>()
  for (const match of matches) {
    if (!unique.has(match.inventory.sourceRow)) {
      unique.set(match.inventory.sourceRow, match)
    }
  }
  return [...unique.values()]
}

export async function createValidationPatchPlan(
  input: ValidationPatchPlanInput,
): Promise<ValidationPatchPlanResult> {
  const patches: LabelPatch[] = []
  const dateOnlyPatchCandidates: LabelPatch[] = []
  const dateOnlyLabels: DateOnlyLabel[] = []
  const matchedLabelPaths = new Set(input.matching.matches.map((match) => match.label.relativePath))
  for (const label of input.coldLabels) {
    if (matchedLabelPaths.has(label.relativePath)) {
      continue
    }
    dateOnlyPatchCandidates.push(
      createDateOnlyPatch(label, input.manufacturingDate, LABEL_DATE_POLICY.cold),
    )
    dateOnlyLabels.push({
      kind: "cold_storage",
      partName: label.partName,
      relativePath: label.relativePath,
    })
  }
  const selectedByPath = new Map(input.selectedLabels.map((label) => [label.relativePath, label]))
  const coldLabelPaths = new Set(input.coldLabels.map((label) => label.relativePath))
  for (const skipped of input.matching.skippedLabels) {
    const label = selectedByPath.get(skipped.relativePath)
    if (label !== undefined && !coldLabelPaths.has(skipped.relativePath)) {
      dateOnlyPatchCandidates.push(
        createDateOnlyPatch(label, input.manufacturingDate, LABEL_DATE_POLICY.standard),
      )
      dateOnlyLabels.push(skipped)
    }
  }
  for (const label of input.matching.unmatchedLabels) {
    if (coldLabelPaths.has(label.relativePath)) {
      continue
    }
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
    if (coldLabelPaths.has(dateOnlyLabel.relativePath)) {
      return []
    }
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
      ...input.matching.matches.map((match) => match.inventory.historyNumber),
      ...dateOnlyHistory.histories.map((history) => history.historyNumber),
    ],
    input.meatWatch,
  )
  if (!lookup.ok) {
    return { ok: false, error: lookup.error }
  }

  const rejectedDateOnlyPaths = new Set(dateOnlyHistory.invalidRelativePaths)
  for (const history of dateOnlyHistory.histories) {
    const historyNumber = String(history.historyNumber)
    if (lookup.failedHistoryNumbers.has(historyNumber)) {
      rejectedDateOnlyPaths.add(history.relativePath)
      failedFiles.push({
        reason: "history_lookup_failed",
        relativePath: history.relativePath,
      })
    } else if (lookup.unknownHistoryNumbers.has(historyNumber)) {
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
  for (const representative of uniqueMatchesBySourceRow(input.matching.matches)) {
    const historyNumber = String(representative.inventory.historyNumber)
    const relatedMatches = input.matching.matches.filter(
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
    if (lookup.failedHistoryNumbers.has(historyNumber)) {
      for (const match of relatedMatches) {
        failedFiles.push({
          reason: "history_lookup_failed",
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

  return {
    acceptedDateOnlyLabels,
    failedFiles,
    normalCount,
    ok: true,
    patches,
    replacementList,
  }
}
