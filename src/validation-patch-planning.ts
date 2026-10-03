import { Temporal } from "@js-temporal/polyfill"
import { validateEmbeddedHistories } from "./embedded-history-validation.ts"
import type { PeriodEnd } from "./expiry-policy.ts"
import { classifyExpiry } from "./expiry-policy.ts"
import type { RoutedHistoryGateway } from "./history-provider-routing.ts"
import { type HistoryNumber, parseHistoryNumber } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelPatch } from "./label-patch.ts"
import { type LabelPeriodRule, readLabelExpiryTerms } from "./label-period-rule.ts"
import { historyMatchesLabelSpecies } from "./label-species.ts"
import type { PrintedDuration } from "./printed-duration.ts"
import { inventoryProductIdentityKey, selectVerifiedHistoryCandidate } from "./product-mapping.ts"
import { lookupSlaughterPeriods, type StandardLabelMatches } from "./validation-data.ts"
import type {
  EffectiveHistoryDecision,
  HistoryCandidateChoice,
  HistoryChoiceRequired,
  LabelHistorySource,
  ValidationFileFailure,
  ValidationNotice,
} from "./validation-plan.ts"
import { createReplacementNotice } from "./validation-plan.ts"
import type { ValidationSessionError } from "./validation-session.ts"

type ResolvedLabelHistory = {
  readonly historyNumber: HistoryNumber
  readonly label: LabelFile
  readonly replacedManualHistoryNumber?: string
  readonly source: LabelHistorySource["source"]
  readonly sourceRow?: number
}

type ValidationPatchPlanInput = {
  readonly effectiveHistories?: ReadonlyMap<string, EffectiveHistoryDecision>
  /** Period rules read from each label's registered template (managed mode). */
  readonly templatePeriodRules?: ReadonlyMap<string, LabelPeriodRule>
  readonly manufacturingDate: Temporal.PlainDate
  readonly matching: StandardLabelMatches
  readonly historyGateway: RoutedHistoryGateway
  readonly historyChoices?: ReadonlyMap<string, HistoryCandidateChoice>
}

type ValidationPatchPlanResult =
  | {
      readonly failedFiles: readonly ValidationFileFailure[]
      readonly historySources: readonly LabelHistorySource[]
      readonly normalCount: number
      readonly ok: true
      readonly patches: readonly LabelPatch[]
      readonly replacementList: readonly ValidationNotice[]
    }
  | { readonly error: ValidationSessionError; readonly ok: false }

export async function createValidationPatchPlan(
  input: ValidationPatchPlanInput,
): Promise<ValidationPatchPlanResult> {
  if (input.matching.mappingRequired.length > 0) {
    return {
      ok: false,
      error: { kind: "mapping_required", mappings: input.matching.mappingRequired },
    }
  }

  const fallbackLabels = input.matching.fallbackLabels.map((fallback) => fallback.label)
  const embedded = await validateEmbeddedHistories(fallbackLabels)
  if (!embedded.ok) {
    return { ok: false, error: { kind: "source_changed", source: "labels" } }
  }

  const failedFiles: ValidationFileFailure[] = []
  const resolved: ResolvedLabelHistory[] = [
    ...input.matching.matches.map((match) => ({
      historyNumber: match.inventory.historyNumber,
      label: match.label,
      source: "xlsx" as const,
      sourceRow: match.inventory.sourceRow,
    })),
    ...embedded.histories.map((history) => ({
      historyNumber: history.historyNumber,
      label: history.label,
      source: "embedded" as const,
    })),
  ]

  const effective: ResolvedLabelHistory[] = []
  for (const label of embedded.invalidLabels) {
    const decision = input.effectiveHistories?.get(label.relativePath)
    switch (decision?.kind) {
      case "resolved": {
        const historyNumber = parseHistoryNumber(decision.historyNumber)
        if (historyNumber !== null) {
          effective.push({
            historyNumber,
            label,
            source: decision.source,
            ...(decision.replacedManualHistoryNumber === undefined
              ? {}
              : { replacedManualHistoryNumber: decision.replacedManualHistoryNumber }),
          })
        } else {
          failedFiles.push({ reason: "invalid_history_number", relativePath: label.relativePath })
        }
        break
      }
      case "blocked":
        failedFiles.push({ reason: decision.reason, relativePath: label.relativePath })
        break
      case undefined:
        failedFiles.push({ reason: "invalid_history_number", relativePath: label.relativePath })
        break
      default: {
        const unreachable: never = decision
        return unreachable
      }
    }
  }
  for (const item of resolved) {
    const decision = input.effectiveHistories?.get(item.label.relativePath)
    if (decision === undefined) {
      if (
        !effective.some(
          (existing) =>
            existing.label.relativePath === item.label.relativePath &&
            existing.historyNumber === item.historyNumber,
        )
      ) {
        effective.push(item)
      }
      continue
    }
    if (decision.kind === "blocked") {
      failedFiles.push({ reason: decision.reason, relativePath: item.label.relativePath })
      continue
    }
    const historyNumber = parseHistoryNumber(decision.historyNumber)
    const selected =
      historyNumber === null
        ? item
        : {
            ...item,
            historyNumber,
            source: decision.source,
            ...(decision.replacedManualHistoryNumber === undefined
              ? {}
              : { replacedManualHistoryNumber: decision.replacedManualHistoryNumber }),
          }
    if (
      !effective.some(
        (existing) =>
          existing.label.relativePath === selected.label.relativePath &&
          existing.historyNumber === selected.historyNumber,
      )
    ) {
      effective.push(selected)
    }
  }

  const conflict = effective.find(
    (item) => !historyMatchesLabelSpecies(item.label, item.historyNumber),
  )
  if (conflict !== undefined) {
    return {
      ok: false,
      error: {
        kind: "label_matching_failed",
        cause: {
          kind: "label_species_conflict",
          partName: conflict.label.partName,
          relativePath: conflict.label.relativePath,
        },
      },
    }
  }

  const eligible: (ResolvedLabelHistory & {
    readonly expiryRule: LabelHistorySource["expiryRule"]
    readonly periodEnd: PeriodEnd
    readonly printedDuration: PrintedDuration
  })[] = []
  for (const item of effective) {
    const printed = await readLabelExpiryTerms(item.label)
    if (!printed.ok) {
      if (printed.reason === "source_changed") {
        return { ok: false, error: { kind: "source_changed", source: "labels" } }
      }
      failedFiles.push({ reason: printed.reason, relativePath: item.label.relativePath })
      continue
    }
    // The template keeps the label's own rule even after a capped or hand-edited expiry.
    const template = input.templatePeriodRules?.get(item.label.relativePath)
    const templateRule =
      template?.duration.unit === printed.duration.unit &&
      template.duration.value === printed.duration.value
        ? template.periodEnd
        : null
    const periodEnd = templateRule ?? printed.periodEnd ?? "day_before"
    const note =
      templateRule === null && printed.periodEnd === null
        ? ("default_rule" as const)
        : templateRule !== null && printed.periodEnd !== null && templateRule !== printed.periodEnd
          ? ("template_rule_over_label" as const)
          : null
    eligible.push({
      ...item,
      expiryRule: note === null ? undefined : { note, periodEnd },
      periodEnd,
      printedDuration: printed.duration,
    })
  }

  const lookup = await lookupSlaughterPeriods(
    eligible.map((item) => item.historyNumber),
    input.historyGateway,
  )
  if (!lookup.ok) {
    return {
      ok: false,
      error: { failures: lookup.error.failures, kind: "trace_sources_blocked" },
    }
  }

  const groups = new Map<string, typeof eligible>()
  for (const item of eligible) {
    const group = groups.get(item.label.relativePath) ?? []
    group.push(item)
    groups.set(item.label.relativePath, group)
  }
  const selectedItems: typeof eligible = []
  const choicesRequired: HistoryChoiceRequired[] = []
  for (const [relativePath, group] of groups) {
    const first = group[0]
    if (first === undefined) continue
    const unavailable = group.find(
      (item) =>
        lookup.unknownHistoryNumbers.has(String(item.historyNumber)) ||
        lookup.failedHistoryNumbers.has(String(item.historyNumber)),
    )
    if (unavailable !== undefined) {
      selectedItems.push(unavailable)
      continue
    }
    if (group.length === 1) {
      selectedItems.push(first)
      continue
    }
    const inventory = input.matching.matches.find(
      (match) => match.label.relativePath === relativePath,
    )?.inventory
    if (inventory === undefined) {
      return {
        ok: false,
        error: { kind: "source_changed", source: "labels" },
      }
    }
    const productMappingKey = inventoryProductIdentityKey(inventory)
    const periods = group.flatMap((item) => {
      const period = lookup.periods.get(String(item.historyNumber))
      return period === undefined ? [] : [{ historyNumber: String(item.historyNumber), ...period }]
    })
    if (periods.length !== group.length) {
      return {
        ok: false,
        error: {
          kind: "meatwatch_lookup_failed",
          historyNumber: String(first.historyNumber),
          cause: { kind: "malformed_response" },
        },
      }
    }
    const requested = input.historyChoices?.get(relativePath)
    const selected = selectVerifiedHistoryCandidate(
      periods.map((period) => period.historyNumber),
      lookup.periods,
      requested?.productMappingKey === productMappingKey ? requested : undefined,
    )
    if (selected.kind === "unverified") {
      return {
        ok: false,
        error: {
          kind: "meatwatch_lookup_failed",
          historyNumber: String(first.historyNumber),
          cause: { kind: "malformed_response" },
        },
      }
    }
    if (selected.kind === "choice_required") {
      choicesRequired.push({
        relativePath,
        productMappingKey,
        candidateHistoryNumbers: periods.map((period) => period.historyNumber).sort(),
        options: periods
          .filter((period) => selected.historyNumbers.includes(period.historyNumber))
          .map((period) => ({
            historyNumber: period.historyNumber,
            slaughterStartDate: period.startDate.toString(),
            slaughterEndDate: period.endDate?.toString() ?? null,
          })),
      })
    } else {
      const item = group.find((candidate) => candidate.historyNumber === selected.historyNumber)
      if (item !== undefined) selectedItems.push(item)
    }
  }
  if (choicesRequired.length > 0) {
    return { ok: false, error: { kind: "history_choice_required", items: choicesRequired } }
  }

  const historySources: LabelHistorySource[] = []
  const patches: LabelPatch[] = []
  const replacementList: ValidationNotice[] = []
  const countedHistories = new Set<string>()
  let normalCount = 0

  for (const item of selectedItems) {
    const historyNumber = String(item.historyNumber)
    if (lookup.unknownHistoryNumbers.has(historyNumber)) {
      const provider = lookup.historyProviders.get(historyNumber)
      failedFiles.push({
        ...(provider === undefined ? {} : { provider }),
        reason: "history_number_not_registered",
        relativePath: item.label.relativePath,
      })
      continue
    }
    if (lookup.failedHistoryNumbers.has(historyNumber)) {
      const provider = lookup.historyProviders.get(historyNumber)
      failedFiles.push({
        ...(provider === undefined ? {} : { provider }),
        reason: "history_lookup_failed",
        relativePath: item.label.relativePath,
      })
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
      periodEnd: item.periodEnd,
      printedDuration: item.printedDuration,
      slaughterStartDate: slaughterPeriod.startDate,
    })
    if (
      decision.rejectionReason === "manufacturing_before_slaughter" ||
      (slaughterPeriod.endDate !== null &&
        Temporal.PlainDate.compare(input.manufacturingDate, slaughterPeriod.endDate) < 0)
    ) {
      failedFiles.push({
        historyNumber,
        historySource: item.source,
        reason: "manufacturing_before_slaughter",
        relativePath: item.label.relativePath,
      })
      continue
    }
    if (!countedHistories.has(historyNumber)) {
      countedHistories.add(historyNumber)
      const notice = createReplacementNotice(
        {
          historyNumber,
          partName: item.label.partName,
          ...(item.sourceRow === undefined ? {} : { sourceRow: item.sourceRow }),
        },
        decision,
      )
      if (notice === null) {
        normalCount += 1
      } else {
        replacementList.push(notice)
      }
    }
    if (!decision.writable) {
      failedFiles.push({
        historyNumber,
        historySource: item.source,
        reason: "maximum_expiry_too_close",
        relativePath: item.label.relativePath,
      })
      continue
    }
    patches.push({
      label: item.label,
      values: {
        historyNumber,
        kind: "history_and_dates",
        manufacturingDate: input.manufacturingDate,
        practicalExpiry: decision.practicalExpiry,
      },
    })
    historySources.push({
      ...(item.expiryRule === undefined ? {} : { expiryRule: item.expiryRule }),
      relativePath: item.label.relativePath,
      source: item.source,
      ...(item.replacedManualHistoryNumber === undefined
        ? {}
        : { replacedManualHistoryNumber: item.replacedManualHistoryNumber }),
    })
  }

  return {
    failedFiles,
    historySources,
    normalCount,
    ok: true,
    patches,
    replacementList,
  }
}
