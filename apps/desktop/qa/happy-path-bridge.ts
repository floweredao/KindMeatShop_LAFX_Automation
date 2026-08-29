import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { ipcMain } from "electron"
import { z } from "zod"
import {
  classifyHistoryProvider,
  type RoutedHistoryGateway,
} from "../../../src/history-provider-routing.ts"
import type { HistoryNumber } from "../../../src/inventory-table.ts"
import type { ProductMappingBinding } from "../../../src/product-mapping.ts"
import type {
  DesktopCompletionHistoryEntry,
  DesktopSettings,
  DesktopSnapshot,
  DesktopSourceConnectionRequest,
  DesktopValidationRequest,
} from "../electron/contracts.ts"
import { listDesktopLabelFiles } from "../electron/label-list-adapter.ts"
import { runDesktopValidation } from "../electron/validation-adapter.ts"

const HappyPathQaConfigSchema = z.object({
  archiveDirectory: z.string().min(1),
  alternateColdHistoryNumber: z.string().min(1),
  coldHistoryNumber: z.string().min(1),
  historyNumber: z.string().min(1),
  individualLabelPath: z.string().min(1),
  inventoryWorkbook: z.string().min(1),
  labelFolder: z.string().min(1),
  lookupFile: z.string().min(1),
  manufacturingDate: z.iso.date(),
  meatWatchSystemId: z.string().min(1),
  mtraceServiceKey: z.string().min(1),
  outputDirectory: z.string().min(1),
  resultFile: z.string().min(1),
  sessionId: z.string().min(1),
  slaughterStartDate: z.iso.date(),
})

type HappyPathQaConfig = z.infer<typeof HappyPathQaConfigSchema>

const emptySettings: DesktopSettings = {
  archiveDirectory: "",
  inventoryWorkbook: "",
  labelFolder: "",
  meatWatchSystemId: "",
  openAtLogin: false,
  outputDirectory: "",
}

let qaSettings: DesktopSettings = emptySettings
let completionHistory: DesktopCompletionHistoryEntry[] = []
let lookupHistoryNumbers: string[] = []
let mappingBindings: ProductMappingBinding[] = []

function readConfig(): HappyPathQaConfig {
  const configPath = process.env["KINDMEAT_DESKTOP_QA_CONFIG"]
  if (configPath === undefined) {
    throw new Error("KINDMEAT_DESKTOP_QA_CONFIG is required for the development QA bridge")
  }
  return HappyPathQaConfigSchema.parse(JSON.parse(readFileSync(configPath, "utf8")))
}

function snapshot(): DesktopSnapshot {
  return {
    connection: { kind: "connected" },
    completionHistory,
    settings: qaSettings,
  }
}

function gateway(config: HappyPathQaConfig): RoutedHistoryGateway {
  return {
    checkConnections: async () => ({ ok: true }),
    lookupSlaughterPeriod: async (historyNumber: HistoryNumber) => {
      const value = String(historyNumber)
      lookupHistoryNumbers.push(`${classifyHistoryProvider(value)}:${value}`)
      return value === config.historyNumber ||
        value === config.coldHistoryNumber ||
        value === config.alternateColdHistoryNumber
        ? {
            ok: true,
            slaughterPeriod: {
              endDate: null,
              startDate: Temporal.PlainDate.from(config.slaughterStartDate),
            },
          }
        : { ok: false, error: { kind: "unknown_record" } }
    },
  }
}

function replaceHandler(channel: string, listener: Parameters<typeof ipcMain.handle>[1]): void {
  ipcMain.removeHandler(channel)
  ipcMain.handle(channel, listener)
}

function installHappyPathQaHandlers(): void {
  qaSettings = emptySettings
  completionHistory = []
  mappingBindings = []

  replaceHandler("kindmeat:get-snapshot", async () => snapshot())
  replaceHandler(
    "kindmeat:check-source-connection",
    async (_event, request: DesktopSourceConnectionRequest) => {
      if (
        request.source === "mtrace_domestic" &&
        request.serviceKey !== readConfig().mtraceServiceKey
      ) {
        throw new Error("Renderer did not pass the configured Mtrace API key")
      }
      return { kind: "ready", source: request.source }
    },
  )
  replaceHandler("kindmeat:clear-completion-history", async () => {
    completionHistory = []
    return snapshot()
  })
  replaceHandler("kindmeat:list-label-files", async () =>
    listDesktopLabelFiles(readConfig().labelFolder),
  )
  replaceHandler("kindmeat:choose-archive-directory", async () => readConfig().archiveDirectory)
  replaceHandler("kindmeat:choose-inventory-workbook", async () => readConfig().inventoryWorkbook)
  replaceHandler("kindmeat:choose-label-folder", async () => readConfig().labelFolder)
  replaceHandler("kindmeat:choose-output-directory", async () => readConfig().outputDirectory)
  replaceHandler("kindmeat:choose-individual-label", async () => readConfig().individualLabelPath)
  replaceHandler("kindmeat:choose-excluded-labels", async () => {
    const config = readConfig()
    return [path.relative(config.labelFolder, config.individualLabelPath).split(path.sep).join("/")]
  })
  replaceHandler("kindmeat:open-split-label-folders", async () => ({ kind: "opened" }))
  replaceHandler(
    "kindmeat:save-product-mapping",
    async (_event, binding: ProductMappingBinding) => {
      mappingBindings = [
        binding,
        ...mappingBindings.filter(
          (candidate) =>
            candidate.label.species !== binding.label.species ||
            candidate.label.partName !== binding.label.partName,
        ),
      ]
      return snapshot()
    },
  )
  replaceHandler("kindmeat:save-settings", async (_event, settings: DesktopSettings) => {
    qaSettings = { ...settings }
    return snapshot()
  })
  replaceHandler("kindmeat:run-validation", async (_event, request: DesktopValidationRequest) => {
    const currentConfig = readConfig()
    lookupHistoryNumbers = []
    const result = await runDesktopValidation(qaSettings, request, {
      manufacturingDate: Temporal.PlainDate.from(currentConfig.manufacturingDate),
      historyGateway: gateway(currentConfig),
      mappingBindings,
      sessionId: currentConfig.sessionId,
    })
    writeFileSync(currentConfig.resultFile, `${JSON.stringify(result, null, 2)}\n`, "utf8")
    writeFileSync(
      currentConfig.lookupFile,
      `${JSON.stringify(lookupHistoryNumbers, null, 2)}\n`,
      "utf8",
    )
    if (result.kind === "completed") {
      const completionEntryId = `qa-${currentConfig.sessionId}`
      completionHistory = [
        {
          archivedPath: result.archivedPath ?? null,
          completedAt: new Date().toISOString(),
          id: completionEntryId,
          mode: request.mode,
          result,
        },
        ...completionHistory,
      ]
      return { ...result, completionEntryId }
    }
    return result
  })
}

installHappyPathQaHandlers()
