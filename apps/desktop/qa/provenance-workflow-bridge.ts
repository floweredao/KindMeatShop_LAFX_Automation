import { randomUUID } from "node:crypto"
import { existsSync, readFileSync, renameSync, watch, writeFileSync } from "node:fs"
import path from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { app, ipcMain } from "electron"
import { z } from "zod"
import type { RoutedHistoryGateway } from "../../../src/history-provider-routing.ts"
import type { HistoryNumber } from "../../../src/inventory-table.ts"
import { createAppStateStore } from "../electron/app-state-store.ts"
import type {
  DesktopHistoryReviewDecision,
  DesktopSettings,
  DesktopSnapshot,
  DesktopValidationRequest,
} from "../electron/contracts.ts"
import { listDesktopLabelFiles } from "../electron/label-list-adapter.ts"
import {
  createLedgerCloser,
  openProvenanceLedger,
  type ProvenanceLedger,
} from "../electron/provenance-ledger.ts"
import { acceptDesktopHistoryReviews } from "../electron/provenance-validation-desktop.ts"
import { runDesktopValidation } from "../electron/validation-adapter.ts"

const QaConfigSchema = z.strictObject({
  actionLogFile: z.string().min(1),
  archiveDirectory: z.string().min(1),
  gatewayMode: z.enum(["ready", "unavailable"]),
  gatewayReleaseFile: z.string().min(1).nullable(),
  individualLabelPath: z.string().min(1),
  inventoryWorkbook: z.string().min(1),
  labelFolder: z.string().min(1),
  ledgerPath: z.string().min(1),
  manufacturingDate: z.iso.date(),
  outputDirectory: z.string().min(1),
  sessionId: z.string().min(1),
  slaughterPeriods: z
    .record(
      z.string().min(1),
      z.strictObject({ endDate: z.iso.date().nullable(), startDate: z.iso.date() }),
    )
    .optional(),
  slaughterStartDate: z.iso.date(),
  stateFile: z.string().min(1),
})
const ActionSchema = z.strictObject({
  at: z.iso.datetime(),
  detail: z.record(z.string(), z.unknown()),
  event: z.string().min(1),
  sessionId: z.string().min(1),
})
const ActionLogSchema = z.array(ActionSchema)

type QaConfig = z.infer<typeof QaConfigSchema>
type QaAction = z.infer<typeof ActionSchema>

class QaBridgeError extends Error {
  override readonly name = "QaBridgeError"
}

function config(): QaConfig {
  const configPath = process.env["KINDMEAT_DESKTOP_QA_CONFIG"]
  if (configPath === undefined) throw new QaBridgeError("Missing QA config path")
  return QaConfigSchema.parse(JSON.parse(readFileSync(configPath, "utf8")))
}

function actions(target: string): QaAction[] {
  try {
    return ActionLogSchema.parse(JSON.parse(readFileSync(target, "utf8")))
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) throw error
    return []
  }
}

function record(event: string, detail: Readonly<Record<string, unknown>> = {}): void {
  const current = config()
  const next = [
    ...actions(current.actionLogFile),
    { at: new Date().toISOString(), detail, event, sessionId: current.sessionId },
  ] satisfies QaAction[]
  const temporaryPath = `${current.actionLogFile}.tmp`
  writeFileSync(temporaryPath, `${JSON.stringify(next, null, 2)}\n`, "utf8")
  renameSync(temporaryPath, current.actionLogFile)
}

function settings(current: QaConfig): DesktopSettings {
  return {
    archiveDirectory: current.archiveDirectory,
    inventoryWorkbook: current.inventoryWorkbook,
    labelFolder: current.labelFolder,
    meatWatchSystemId: "qa-routed-gateway",
    mtraceServiceKey: "qa-routed-gateway",
    openAtLogin: false,
    outputDirectory: current.outputDirectory,
  }
}

async function waitForGatewayRelease(target: string | null): Promise<void> {
  if (target === null || existsSync(target)) return
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      watcher.close()
      reject(new QaBridgeError("Timed out waiting for the QA gateway release signal"))
    }, 30_000)
    const watcher = watch(path.dirname(target), (_event, name) => {
      if (name?.toString() !== path.basename(target) || !existsSync(target)) return
      clearTimeout(timeout)
      watcher.close()
      resolve()
    })
  })
}

function gateway(current: QaConfig): RoutedHistoryGateway {
  const failure = {
    failures: [{ provider: "meatwatch_import" as const, reason: "network_failure" as const }],
    ok: false as const,
  }
  return {
    checkConnections: async () => (current.gatewayMode === "ready" ? { ok: true } : failure),
    lookupSlaughterPeriod: async (historyNumber: HistoryNumber) => {
      await waitForGatewayRelease(current.gatewayReleaseFile)
      const period = current.slaughterPeriods?.[String(historyNumber)]
      return current.gatewayMode === "ready"
        ? {
            ok: true,
            slaughterPeriod: {
              endDate:
                period?.endDate === undefined || period.endDate === null
                  ? null
                  : Temporal.PlainDate.from(period.endDate),
              startDate: Temporal.PlainDate.from(period?.startDate ?? current.slaughterStartDate),
            },
          }
        : { ok: false, error: { kind: "network_failure" } }
    },
  }
}

function replaceHandler(channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void {
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, listener)
}

const opened = await openProvenanceLedger({ databasePath: config().ledgerPath })
if (opened.kind !== "ready") throw new QaBridgeError(`Ledger open failed: ${opened.reason}`)
const ledger: ProvenanceLedger = opened.ledger
const closeLedger = createLedgerCloser(ledger)
app.on("before-quit", closeLedger)
app.on("will-quit", closeLedger)
record("bridge-open", { runtime: ledger.runtimeFacts() })

async function snapshot(): Promise<DesktopSnapshot> {
  const current = config()
  const state = await createAppStateStore(current.stateFile).read()
  return {
    completionHistory: state.completionHistory.map((entry) => ({
      ...entry,
      result: { ...entry.result, kind: "completed" },
    })),
    connection: { kind: "connected" },
    mappings: state.mappings,
    settings: settings(current),
  }
}

replaceHandler("kindmeat:get-snapshot", snapshot)
replaceHandler("kindmeat:get-connection", async () => ({ kind: "connected" }))
replaceHandler("kindmeat:check-source-connection", async (_event, request: { source: string }) => {
  const current = config()
  return current.gatewayMode === "ready"
    ? { kind: "ready", source: request.source }
    : { kind: "unavailable", reason: "network_failure", source: request.source }
})
replaceHandler("kindmeat:list-label-files", async () => listDesktopLabelFiles(config().labelFolder))
replaceHandler("kindmeat:choose-archive-directory", async () => config().archiveDirectory)
replaceHandler("kindmeat:choose-inventory-workbook", async () => config().inventoryWorkbook)
replaceHandler("kindmeat:choose-label-folder", async () => config().labelFolder)
replaceHandler("kindmeat:choose-output-directory", async () => config().outputDirectory)
replaceHandler("kindmeat:choose-individual-label", async () => config().individualLabelPath)
replaceHandler("kindmeat:choose-excluded-labels", async () => [])
replaceHandler("kindmeat:open-split-label-folders", async () => ({ kind: "opened" }))
replaceHandler("kindmeat:save-settings", async () => snapshot())
replaceHandler("kindmeat:clear-completion-history", async () => {
  await createAppStateStore(config().stateFile).clearCompletionHistory()
  return snapshot()
})
replaceHandler("kindmeat:save-product-mapping", async (_event, binding) => {
  await createAppStateStore(config().stateFile).upsertMapping(binding)
  return snapshot()
})
replaceHandler(
  "kindmeat:accept-history-reviews",
  async (_event, decisions: readonly DesktopHistoryReviewDecision[]) => {
    const current = config()
    const state = await createAppStateStore(current.stateFile).read()
    record("review-submit", {
      choices: decisions.map((decision) => decision.choice),
      count: decisions.length,
      paths: decisions.map((decision) => decision.token.relativePath),
    })
    const result = await acceptDesktopHistoryReviews(
      {
        currentRoot: state.completionHistory[0]?.result.outputPath ?? null,
        historyGateway: gateway(current),
        ledger,
        mappingBindings: state.mappings,
        settings: settings(current),
        stagingParentPath: path.dirname(current.stateFile),
      },
      decisions,
    )
    record("review-result", result)
    return result
  },
)
replaceHandler("kindmeat:run-validation", async (_event, request: DesktopValidationRequest) => {
  const current = config()
  const store = createAppStateStore(current.stateFile)
  const state = await store.read()
  record("run-start", { mode: request.mode, correction: request.historyCorrection ?? null })
  const result = await runDesktopValidation(settings(current), request, {
    historyGateway: gateway(current),
    manufacturingDate: Temporal.PlainDate.from(current.manufacturingDate),
    mappingBindings: state.mappings,
    provenance: {
      currentRoot: state.completionHistory[0]?.result.outputPath ?? null,
      ledger,
      stagingParentPath: path.dirname(current.stateFile),
    },
    sessionId: current.sessionId,
  })
  record("run-result", {
    historySources: result.kind === "completed" ? result.historySources : [],
    kind: result.kind,
    outputPath: result.kind === "completed" ? result.outputPath : null,
    reason: result.kind === "completed" || !("reason" in result) ? null : result.reason,
  })
  if (result.kind !== "completed") return result
  const { archivedOutputs = [], ...persistedResult } = result
  if (archivedOutputs.length > 0) await store.relocateCompletionOutputs(archivedOutputs)
  const completionEntryId = randomUUID()
  await store.appendCompletion({
    archivedPath: persistedResult.archivedPath ?? null,
    completedAt: new Date().toISOString(),
    id: completionEntryId,
    mode: request.mode,
    result: persistedResult,
  })
  return { ...persistedResult, completionEntryId }
})
