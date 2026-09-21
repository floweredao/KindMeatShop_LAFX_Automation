import { readFileSync } from "node:fs"
import { BaseWindow, dialog } from "electron"
import { z } from "zod"

const PickerConfiguration = z.strictObject({
  excludedPaths: z.array(z.string().min(1)),
  individualLabelPath: z.string().min(1),
  inventoryWorkbook: z.string().min(1),
  labelFolder: z.string().min(1),
})

class PickerFixtureError extends Error {
  override readonly name = "PickerFixtureError"
}

/**
 * Only the native file-picker response is controlled. The real renderer,
 * preload, settings approval, validation, providers, ledger and publisher run.
 */
dialog.showOpenDialog = async (
  first: Electron.OpenDialogOptions | BaseWindow,
  second?: Electron.OpenDialogOptions,
): Promise<Electron.OpenDialogReturnValue> => {
  const options = first instanceof BaseWindow ? second : first
  const configPath = process.env["KINDMEAT_DESKTOP_QA_CONFIG"]
  if (options === undefined || configPath === undefined)
    throw new PickerFixtureError("Missing picker fixture configuration")
  const config = PickerConfiguration.parse(JSON.parse(readFileSync(configPath, "utf8")))
  const filePaths = options.properties?.includes("openDirectory")
    ? [config.labelFolder]
    : options.properties?.includes("multiSelections")
      ? [...config.excludedPaths]
      : options.filters?.some((filter) => filter.extensions.includes("xlsx"))
        ? [config.inventoryWorkbook]
        : [config.individualLabelPath]
  return { canceled: false, filePaths }
}
