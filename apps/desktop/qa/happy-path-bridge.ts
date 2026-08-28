import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { ipcMain } from "electron"
import { z } from "zod"
import type { HistoryNumber } from "../../../src/inventory-table.ts"
import type { MeatWatchGateway } from "../../../src/meatwatch-gateway.ts"
import type {
  DesktopSettings,
  DesktopSnapshot,
  DesktopValidationRequest,
} from "../electron/contracts.ts"
import { listDesktopLabelFiles } from "../electron/label-list-adapter.ts"
import { runDesktopValidation } from "../electron/validation-adapter.ts"

const HappyPathQaConfigSchema = z.object({
  archiveDirectory: z.string().min(1),
  coldHistoryNumber: z.string().min(1),
  historyNumber: z.string().min(1),
  individualLabelPath: z.string().min(1),
  inventoryWorkbook: z.string().min(1),
  labelFolder: z.string().min(1),
  lookupFile: z.string().min(1),
  manufacturingDate: z.iso.date(),
  meatWatchSystemId: z.string().min(1),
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
let lookupHistoryNumbers: string[] = []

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
    settings: qaSettings,
  }
}

function gateway(config: HappyPathQaConfig): MeatWatchGateway {
  return {
    checkConnection: async () => ({ kind: "connected" }),
    lookupSlaughterPeriod: async (historyNumber: HistoryNumber) => {
      const value = String(historyNumber)
      lookupHistoryNumbers.push(value)
      return value === config.historyNumber || value === config.coldHistoryNumber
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

  replaceHandler("kindmeat:get-snapshot", async () => snapshot())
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
  replaceHandler("kindmeat:save-settings", async (_event, settings: DesktopSettings) => {
    qaSettings = { ...settings }
    return snapshot()
  })
  replaceHandler("kindmeat:run-validation", async (_event, request: DesktopValidationRequest) => {
    const currentConfig = readConfig()
    lookupHistoryNumbers = []
    const result = await runDesktopValidation(qaSettings, request, {
      manufacturingDate: Temporal.PlainDate.from(currentConfig.manufacturingDate),
      meatWatch: gateway(currentConfig),
      sessionId: currentConfig.sessionId,
    })
    writeFileSync(currentConfig.resultFile, `${JSON.stringify(result, null, 2)}\n`, "utf8")
    writeFileSync(
      currentConfig.lookupFile,
      `${JSON.stringify(lookupHistoryNumbers, null, 2)}\n`,
      "utf8",
    )
    return result
  })
}

installHappyPathQaHandlers()
