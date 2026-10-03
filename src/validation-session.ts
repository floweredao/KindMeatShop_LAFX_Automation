import type { Temporal } from "@js-temporal/polyfill"
import { archivePathsShareVolume } from "./archive-volume-preflight.ts"
import type {
  HistoryProvider,
  RequiredProviderCheck,
  RoutedHistoryGateway,
} from "./history-provider-routing.ts"
import type { LabelFolderError } from "./label-inventory.ts"
import { scanLabelFolder } from "./label-inventory.ts"
import {
  type LabelMatchError,
  type MappingRequired,
  matchLabelsToInventory,
} from "./label-matching.ts"
import type { LabelPeriodRule } from "./label-period-rule.ts"
import type { MeatWatchGateway, MeatWatchLookupError } from "./meatwatch-gateway.ts"
import {
  type DailyLabelPublication,
  writeDailyPatchedLabelDirectory,
} from "./patched-label-daily.ts"
import type {
  PatchedLabelOutputError,
  PatchedLabelOutputResult,
  WritePatchedLabelDirectoryInput,
} from "./patched-label-output.ts"
import { PATCHED_LABEL_OUTPUT_KIND, writePatchedLabelDirectory } from "./patched-label-output.ts"
import type { OutputPhaseObserver } from "./patched-label-output-contract.ts"
import type { ProductMappingBinding } from "./product-mapping.ts"
import type { SourceSnapshotVerification } from "./source-integrity.ts"
import { labelInventoriesMatch, readFileSha256 } from "./source-integrity.ts"
import { readStandardLabelData, type StandardLabelMatches } from "./validation-data.ts"
import { createValidationPatchPlan } from "./validation-patch-planning.ts"
import type {
  EffectiveHistoryDecision,
  HistoryCandidateChoice,
  HistoryChoiceRequired,
  LabelHistorySource,
  ValidationFileFailure,
  ValidationNotice,
  ValidationSelection,
} from "./validation-plan.ts"
import { selectValidationLabels } from "./validation-plan.ts"
import type { InventoryWorkbookError } from "./xlsx-reader.ts"

export type {
  LabelHistorySource,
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

type ValidationSessionDependencyBase = {
  readonly publishVerifiedPlan?: (
    input: WritePatchedLabelDirectoryInput,
  ) => Promise<PatchedLabelOutputResult>
  readonly beforePublicationSourceVerification?: () => Promise<void>
  readonly effectiveHistories?: ReadonlyMap<string, EffectiveHistoryDecision>
  readonly templatePeriodRules?: ReadonlyMap<string, LabelPeriodRule>
  readonly mappingBindings?: readonly ProductMappingBinding[]
  readonly matchingWorkspaceId?: string
  readonly workspaceId?: string
  readonly publication?: DailyLabelPublication
  readonly historyChoices?: ReadonlyMap<string, HistoryCandidateChoice>
  readonly observeOutputPhase?: OutputPhaseObserver
  readonly verifyExternalSources?: () => Promise<SourceSnapshotVerification>
}

export type ValidationSessionDependencies = ValidationSessionDependencyBase &
  (
    | { readonly historyGateway: RoutedHistoryGateway; readonly meatWatch?: never }
    | { readonly historyGateway?: never; readonly meatWatch: MeatWatchGateway }
  )

export type ValidationSessionError =
  | {
      readonly failures: Extract<RequiredProviderCheck, { readonly ok: false }>["failures"]
      readonly kind: "trace_sources_blocked"
    }
  | { readonly cause: InventoryWorkbookError; readonly kind: "inventory_workbook_failed" }
  | { readonly cause: LabelFolderError; readonly kind: "label_folder_failed" }
  | { readonly cause: LabelMatchError; readonly kind: "label_matching_failed" }
  | { readonly kind: "excluded_label_not_in_folder" }
  | { readonly kind: "individual_label_not_in_folder" }
  | { readonly kind: "label_inventory_changed" }
  | { readonly kind: "mapping_required"; readonly mappings: readonly MappingRequired[] }
  | { readonly kind: "history_choice_required"; readonly items: readonly HistoryChoiceRequired[] }
  | {
      readonly cause: MeatWatchLookupError
      readonly historyNumber: string
      readonly kind: "meatwatch_lookup_failed"
    }
  | { readonly kind: "source_changed"; readonly source: "inventory_workbook" | "labels" }
  | { readonly cause: PatchedLabelOutputError; readonly kind: "output_failed" }

type SuccessfulPatchedLabelOutput = Extract<PatchedLabelOutputResult, { readonly ok: true }>

function compatibilityHistoryGateway(meatWatch: MeatWatchGateway): RoutedHistoryGateway {
  return {
    checkConnections: async (providers) => {
      if (providers.length === 0) return { ok: true }
      const connection = await meatWatch.checkConnection()
      if (connection.kind === "connected") return { ok: true }
      return {
        failures: [...new Set<HistoryProvider>(providers)].map((provider) => ({
          provider,
          reason: connection.reason,
        })),
        ok: false,
      }
    },
    lookupSlaughterPeriod: meatWatch.lookupSlaughterPeriod,
  }
}

function historyGatewayFor(dependencies: ValidationSessionDependencies): RoutedHistoryGateway {
  return dependencies.historyGateway ?? compatibilityHistoryGateway(dependencies.meatWatch)
}

export type ValidationSessionResult =
  | {
      readonly historySources: readonly LabelHistorySource[]
      readonly failedFiles: readonly ValidationFileFailure[]
      readonly modifiedFiles: readonly string[]
      readonly normalCount: number
      readonly ok: true
      readonly output: SuccessfulPatchedLabelOutput | null
      readonly replacementList: readonly ValidationNotice[]
    }
  | { readonly ok: false; readonly error: ValidationSessionError }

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
  if (
    dependencies.publishVerifiedPlan === undefined &&
    input.archiveDirectory !== undefined &&
    !(await archivePathsShareVolume(input.outputDirectory, input.archiveDirectory))
  ) {
    return {
      ok: false,
      error: { cause: { kind: "cross_volume_archive" }, kind: "output_failed" },
    }
  }
  let inventoryHash: string | null = null
  const noInventoryMatching = matchLabelsToInventory(
    selected.labels,
    [],
    dependencies.mappingBindings,
    dependencies.workspaceId ?? dependencies.matchingWorkspaceId,
  )
  if (!noInventoryMatching.ok) {
    return { ok: false, error: { cause: noInventoryMatching.error, kind: "label_matching_failed" } }
  }
  let matching: StandardLabelMatches = noInventoryMatching
  const labelsForInventory = input.inventoryWorkbook.trim() === "" ? [] : selected.labels
  if (labelsForInventory.length > 0) {
    const standardData = await readStandardLabelData(
      input.inventoryWorkbook,
      labelsForInventory,
      dependencies.mappingBindings,
      dependencies.workspaceId ?? dependencies.matchingWorkspaceId,
    )
    if (!standardData.ok) {
      return { ok: false, error: standardData.error }
    }
    inventoryHash = standardData.inventoryHash
    matching = standardData.matching
  }

  const plan = await createValidationPatchPlan({
    ...(dependencies.effectiveHistories === undefined
      ? {}
      : { effectiveHistories: dependencies.effectiveHistories }),
    historyGateway: historyGatewayFor(dependencies),
    ...(dependencies.templatePeriodRules === undefined
      ? {}
      : { templatePeriodRules: dependencies.templatePeriodRules }),
    ...(dependencies.historyChoices === undefined
      ? {}
      : { historyChoices: dependencies.historyChoices }),
    manufacturingDate: input.manufacturingDate,
    matching,
  })
  if (!plan.ok) {
    return plan
  }
  const { failedFiles, historySources, normalCount, patches, replacementList } = plan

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

  if (patches.length === 0 && dependencies.publication === undefined) {
    return {
      historySources,
      failedFiles,
      modifiedFiles: [],
      normalCount,
      ok: true,
      output: null,
      replacementList,
    }
  }
  const outputInput: WritePatchedLabelDirectoryInput = {
    ...(input.archiveDirectory === undefined ? {} : { archiveDirectory: input.archiveDirectory }),
    ...(dependencies.beforePublicationSourceVerification === undefined
      ? {}
      : { beforeSourceVerification: dependencies.beforePublicationSourceVerification }),
    ...(dependencies.observeOutputPhase === undefined
      ? {}
      : { observeOutputPhase: dependencies.observeOutputPhase }),
    ...(dependencies.verifyExternalSources === undefined
      ? {}
      : { verifyExternalSources: dependencies.verifyExternalSources }),
    labels: dependencies.publication === undefined ? selected.labels : initialScan.labels,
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
  }
  const output =
    dependencies.publishVerifiedPlan !== undefined
      ? await dependencies.publishVerifiedPlan(outputInput)
      : dependencies.publication === undefined
        ? await writePatchedLabelDirectory(outputInput)
        : await writeDailyPatchedLabelDirectory(outputInput, {
            ...dependencies.publication,
            invalidatedRelativePaths: [
              ...(dependencies.publication.invalidatedRelativePaths ?? []),
              ...failedFiles.map((failure) => failure.relativePath),
            ],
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
    historySources: historySources.filter((item) => !outputFailedPaths.has(item.relativePath)),
    failedFiles: [...failedFiles, ...output.failedFiles],
    modifiedFiles: output.modifiedFiles,
    normalCount,
    ok: true,
    output,
    replacementList,
  }
}
