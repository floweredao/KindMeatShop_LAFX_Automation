import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { z } from "zod"
import type { DesktopSettings } from "./contracts.ts"

const desktopSettingsSchema = z.object({
  archiveDirectory: z.string().default(""),
  inventoryWorkbook: z.string(),
  labelFolder: z.string(),
  meatWatchSystemId: z.string().trim().max(11).default(""),
  openAtLogin: z.boolean().default(false),
  outputDirectory: z.string(),
})

export const emptyDesktopSettings: DesktopSettings = {
  archiveDirectory: "",
  inventoryWorkbook: "",
  labelFolder: "",
  meatWatchSystemId: "",
  openAtLogin: false,
  outputDirectory: "",
}

export async function readDesktopSettings(settingsPath: string): Promise<DesktopSettings> {
  await restoreSettingsBackup(settingsPath)
  let source: string
  try {
    source = await readFile(settingsPath, "utf8")
  } catch (error) {
    if (isMissingFile(error)) {
      return emptyDesktopSettings
    }
    throw error
  }

  const parsed = desktopSettingsSchema.safeParse(JSON.parse(source))
  if (!parsed.success) {
    throw new Error("Stored desktop settings do not match the required schema")
  }
  return parsed.data
}

export async function writeDesktopSettings(
  settingsPath: string,
  settings: DesktopSettings,
): Promise<DesktopSettings> {
  const parsed = desktopSettingsSchema.parse(settings)
  const directory = path.dirname(settingsPath)
  const temporaryPath = `${settingsPath}.tmp`
  const backupPath = `${settingsPath}.bak`
  await mkdir(directory, { recursive: true })
  await restoreSettingsBackup(settingsPath)

  try {
    await rm(temporaryPath, { force: true })
    await writeFile(temporaryPath, `${JSON.stringify(parsed, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    })
    await rm(backupPath, { force: true })

    let previousSettingsMoved = false
    try {
      await rename(settingsPath, backupPath)
      previousSettingsMoved = true
    } catch (error) {
      if (!isMissingFile(error)) {
        throw error
      }
    }

    try {
      await rename(temporaryPath, settingsPath)
    } catch (error) {
      if (previousSettingsMoved) {
        await rename(backupPath, settingsPath)
      }
      throw error
    }

    if (previousSettingsMoved) {
      await rm(backupPath, { force: true })
    }
  } catch (error) {
    await rm(temporaryPath, { force: true })
    throw error
  }

  return parsed
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT"
}

async function restoreSettingsBackup(settingsPath: string): Promise<void> {
  try {
    await access(settingsPath)
    return
  } catch (error) {
    if (!isMissingFile(error)) {
      throw error
    }
  }

  try {
    await rename(`${settingsPath}.bak`, settingsPath)
  } catch (error) {
    if (!isMissingFile(error)) {
      throw error
    }
  }
}
