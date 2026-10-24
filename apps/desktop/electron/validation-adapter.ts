import { isAbsolute, relative, resolve, sep } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import {
  createRoutedHistoryGateway,
  type RoutedHistoryGateway,
} from "../../../src/history-provider-routing.ts"
import type { MeatWatchGateway } from "../../../src/meatwatch-gateway.ts"
import { createMeatWatchRestGateway, type MeatWatchFetch } from "../../../src/meatwatch-gateway.ts"
import { createMtraceOpenApiGateway } from "../../../src/mtrace-gateway.ts"
import type { DailyLabelPublication } from "../../../src/patched-label-daily.ts"
import type { ProductMappingBinding } from "../../../src/product-mapping.ts"
import type { HistoryCandidateChoice } from "../../../src/validation-plan.ts"
import {
  runValidationSession,
  type ValidationSessionDependencies,
} from "../../../src/validation-session.ts"
import type {
  DesktopNotice,
  DesktopSettings,
  DesktopValidationProgress,
  DesktopValidationRequest,
  DesktopValidationResult,
} from "./contracts.ts"
import { labelCheckReporter, runManagedDesktopValidation } from "./managed-label-validation.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import { provenancePublicationContext } from "./provenance-publication-workspace.ts"
import type { ProvenanceReadySession } from "./provenance-validation-contract.ts"
import {
  skippedLabelPlan,
  stagedValidationRequest,
  withProvenanceRun,
  withSkippedLabels,
} from "./provenance-validation-desktop.ts"

export type DesktopValidationDependencies = {
  readonly managed?: { readonly dataRoot: string; readonly appStatePath: string }
  readonly publishVerifiedPlan?: ValidationSessionDependencies["publishVerifiedPlan"]
  readonly excludedRelativePaths?: readonly string[]
  readonly publication?: DailyLabelPublication
  readonly mappingBindings?: readonly ProductMappingBinding[]
  readonly manufacturingDate: Temporal.PlainDate
  readonly provenance?: {
    readonly currentRoot: string | null
    readonly ledger: ProvenanceLedger
    readonly stagingParentPath: string
  }
  readonly provenanceSession?: ProvenanceReadySession
  readonly reportProgress?: (progress: DesktopValidationProgress) => void
  readonly sessionId: string
} & (
  | { readonly historyGateway: RoutedHistoryGateway; readonly meatWatch?: never }
  | { readonly historyGateway?: never; readonly meatWatch: MeatWatchGateway }
)

export function createDesktopHistoryGateway(
  settings: DesktopSettings,
  fetcher: MeatWatchFetch = fetch,
): RoutedHistoryGateway {
  return createRoutedHistoryGateway({
    meatWatchImport: createMeatWatchRestGateway({
      fetcher,
      systemId: settings.meatWatchSystemId,
    }),
    mtraceDomestic: createMtraceOpenApiGateway({
      fetcher,
      serviceKey: settings.mtraceServiceKey ?? "",
    }),
  })
}

export function createDesktopValidationDependencies(
  settings: DesktopSettings,
): DesktopValidationDependencies {
  return {
    historyGateway: createDesktopHistoryGateway(settings),
    manufacturingDate: Temporal.Now.plainDateISO(),
    sessionId: Temporal.Now.instant().epochMilliseconds.toString(),
  }
}

function serializeNotice(notice: {
  readonly daysRemaining: number
  readonly historyNumber: string
  readonly maximumExpiry: Temporal.PlainDate
  readonly message: string
  readonly partName: string
  readonly practicalExpiry: Temporal.PlainDate
  readonly severity: "expired" | "warning"
}): DesktopNotice {
  return {
    daysRemaining: notice.daysRemaining,
    historyNumber: notice.historyNumber,
    maximumExpiry: notice.maximumExpiry.toString(),
    message: notice.message,
    partName: notice.partName,
    practicalExpiry: notice.practicalExpiry.toString(),
    severity: notice.severity,
  }
}

import { errorMessage } from "./provenance-validation-desktop.ts"

export { errorMessage }

export async function runDesktopValidation(
  settings: DesktopSettings,
  request: DesktopValidationRequest,
  dependencies: DesktopValidationDependencies = createDesktopValidationDependencies(settings),
): Promise<DesktopValidationResult> {
  if (
    request.mode === "bulk" &&
    resolve(settings.labelFolder) !== resolve(request.listedLabelFolder)
  ) {
    return {
      kind: "blocked",
      message: "원본 라벨 폴더가 바뀌었습니다. 파일 목록을 다시 확인하세요.",
      reason: "label_folder_changed",
    }
  }
  if (request.mode === "individual" && request.historyCorrection !== undefined) {
    const selectedRelativePath = relative(resolve(settings.labelFolder), resolve(request.labelPath))
    const portableRelativePath = selectedRelativePath.split(sep).join("/")
    if (
      selectedRelativePath.startsWith("..") ||
      isAbsolute(selectedRelativePath) ||
      portableRelativePath !== request.historyCorrection.relativePath
    ) {
      return {
        kind: "blocked",
        message: "선택한 라벨과 이력번호 수정 대상이 다릅니다. 다시 선택하세요.",
        reason: "invalid_history_correction",
      }
    }
  }
  if (dependencies.managed !== undefined)
    return runManagedDesktopValidation(settings, request, dependencies, runDesktopValidation)
  const historyChoices =
    request.historyChoices === undefined
      ? undefined
      : new Map<string, HistoryCandidateChoice>(
          request.historyChoices.map(({ relativePath, ...choice }) => [relativePath, choice]),
        )
  if (dependencies.provenance !== undefined) {
    const publication = await provenancePublicationContext(
      dependencies.provenance.ledger,
      settings.labelFolder,
      dependencies.excludedRelativePaths ??
        (request.mode === "bulk" ? request.excludedLabelPaths : []),
    )
    const gateway = dependencies.historyGateway ?? createDesktopHistoryGateway(settings)
    const wrapped = await withProvenanceRun(
      {
        ...(request.historyCorrection === undefined
          ? {}
          : {
              appCorrections: new Map([
                [request.historyCorrection.relativePath, request.historyCorrection.historyNumber],
              ]),
            }),
        currentRoot: dependencies.provenance.currentRoot ?? publication.currentRoot,
        ...(historyChoices === undefined ? {} : { xlsxHistoryChoices: historyChoices }),
        historyGateway: gateway,
        ledger: dependencies.provenance.ledger,
        mappingBindings: dependencies.mappingBindings ?? [],
        ...(dependencies.reportProgress === undefined
          ? {}
          : { reportLabelCheck: labelCheckReporter(dependencies.reportProgress) }),
        selection:
          request.mode === "bulk"
            ? {
                excludedRelativePaths: request.excludedLabelPaths,
                kind: "bulk",
                listedRelativePaths: request.listedLabelPaths,
              }
            : { kind: "individual", labelPath: request.labelPath },
        settings,
        stagingParentPath: dependencies.provenance.stagingParentPath,
      },
      async (session) => {
        const plan = skippedLabelPlan(request, settings.labelFolder, session.skippedLabels)
        if (plan.kind === "skip") return { publishedPath: null, result: plan.result }
        const stagedRequest = {
          ...stagedValidationRequest(plan.request, settings.labelFolder, session.labelFolder),
          ...(request.historyChoices === undefined
            ? {}
            : { historyChoices: request.historyChoices }),
        }
        const staged = await runDesktopValidation(settings, stagedRequest, {
          historyGateway: session.historyGateway,
          manufacturingDate: dependencies.manufacturingDate,
          ...(dependencies.mappingBindings === undefined
            ? {}
            : { mappingBindings: dependencies.mappingBindings }),
          provenanceSession: session,
          publication: { ...publication, workspaceId: session.workspaceId },
          sessionId: dependencies.sessionId,
        })
        const result = withSkippedLabels(staged, session.skippedLabels)
        return {
          publishedPath: result.kind === "completed" ? result.outputPath : null,
          result,
        }
      },
    )
    if (wrapped.kind === "blocked") return wrapped
    if (wrapped.kind === "history_review_required") {
      return {
        items: wrapped.items,
        kind: "history_review_required",
        message: "라벨 이력번호 변경을 확인해야 합니다.",
        reason: "history_review_required",
      }
    }
    if (wrapped.kind === "mapping_required") return wrapped
    if (wrapped.kind === "history_choice_required") {
      return { ...wrapped, message: "도축기간이 같거나 겹치는 XLSX 이력번호를 선택하세요." }
    }
    return wrapped.result
  }
  const archiveDirectory = settings.archiveDirectory.trim()
  const result = await runValidationSession(
    {
      ...(archiveDirectory === "" ? {} : { archiveDirectory }),
      inventoryWorkbook: settings.inventoryWorkbook,
      labelFolder: dependencies.provenanceSession?.labelFolder ?? settings.labelFolder,
      manufacturingDate: dependencies.manufacturingDate,
      outputDirectory: settings.outputDirectory,
      selection:
        request.mode === "bulk"
          ? {
              excludedRelativePaths: request.excludedLabelPaths,
              kind: "bulk",
              listedRelativePaths: request.listedLabelPaths,
            }
          : { kind: "individual", labelPath: request.labelPath },
      sessionId: dependencies.sessionId,
    },
    {
      ...(dependencies.publishVerifiedPlan === undefined
        ? {}
        : { publishVerifiedPlan: dependencies.publishVerifiedPlan }),
      ...(dependencies.historyGateway === undefined
        ? { meatWatch: dependencies.meatWatch }
        : { historyGateway: dependencies.historyGateway }),
      ...(dependencies.provenanceSession === undefined
        ? {}
        : {
            effectiveHistories: dependencies.provenanceSession.effectiveHistories,
            templatePeriodRules: dependencies.provenanceSession.templatePeriodRules,
            observeOutputPhase: dependencies.provenanceSession.observeOutputPhase,
            verifyExternalSources: dependencies.provenanceSession.verifyExternalSources,
            workspaceId: dependencies.provenanceSession.workspaceId,
          }),
      ...(dependencies.mappingBindings === undefined
        ? {}
        : { mappingBindings: dependencies.mappingBindings }),
      ...(dependencies.publication === undefined ? {} : { publication: dependencies.publication }),
      ...(historyChoices === undefined ? {} : { historyChoices }),
    },
  )

  if (!result.ok) {
    if (result.error.kind === "history_choice_required") {
      return {
        kind: "history_choice_required",
        items: result.error.items,
        message: "도축기간이 같거나 겹치는 XLSX 이력번호를 선택하세요.",
      }
    }
    if (result.error.kind === "mapping_required") {
      return { kind: "mapping_required", mappings: result.error.mappings }
    }
    return {
      ...(result.error.kind === "trace_sources_blocked" ? { failures: result.error.failures } : {}),
      kind: "blocked",
      message: errorMessage(result.error),
      reason: result.error.kind,
    }
  }

  return {
    archivedCount: result.output?.archivedCount ?? 0,
    archivedOutputs: result.output?.archivedOutputs ?? [],
    archivedPath: result.output?.archivedPath ?? null,
    editedCount: result.output?.editedCount ?? 0,
    ...(result.output?.readyFiles === undefined ? {} : { readyFiles: result.output.readyFiles }),
    failedFiles: result.failedFiles,
    historySources: result.historySources,
    kind: "completed",
    modifiedFiles: result.modifiedFiles,
    outputPath: result.output?.currentPath ?? null,
    replacementList: result.replacementList.map(serializeNotice),
  }
}
