import { randomUUID } from "node:crypto"
import { access, mkdir, open, rename, rm } from "node:fs/promises"
import path from "node:path"
import { z } from "zod"
import { readRegularFileWithinLimit } from "../../../src/bounded-file-read.ts"
import type { DesktopSettings } from "./contracts.ts"

export { createAppStateStore } from "./app-state-store.ts"

const maximumSettingsFileBytes = 64 * 1024
const maximumSettingsPathCharacters = 4096
const SettingsPathSchema = z.string().max(maximumSettingsPathCharacters)
const desktopSettingsSchema = z.object({
  archiveDirectory: SettingsPathSchema.default(""),
  inventoryWorkbook: SettingsPathSchema,
  labelFolder: SettingsPathSchema,
  meatWatchSystemId: z.string().trim().max(11).default(""),
  openAtLogin: z.boolean().default(false),
  outputDirectory: SettingsPathSchema,
})

const settingsTransactions = new Map<string, Promise<void>>()

export const emptyDesktopSettings: DesktopSettings = {
  archiveDirectory: "",
  inventoryWorkbook: "",
  labelFolder: "",
  meatWatchSystemId: "",
  openAtLogin: false,
  outputDirectory: "",
}

export async function readDesktopSettings(settingsPath: string): Promise<DesktopSettings> {
  return withSettingsTransaction(settingsPath, async () => {
    await restoreSettingsBackup(settingsPath)
    const source = await readRegularFileWithinLimit(settingsPath, maximumSettingsFileBytes)
    if (!source.ok) {
      if (source.reason === "unreadable" && !(await pathExists(settingsPath))) {
        return emptyDesktopSettings
      }
      throw new Error("Stored desktop settings are not a bounded regular file")
    }

    const storedValue: unknown = JSON.parse(source.bytes.toString("utf8"))
    const parsed = desktopSettingsSchema.safeParse(storedValue)
    if (!parsed.success) {
      throw new Error("Stored desktop settings do not match the required schema")
    }
    if (hasLegacyMtraceServiceKey(storedValue)) {
      await persistDesktopSettings(settingsPath, parsed.data)
    } else {
      await removeStaleSettingsBackup(settingsPath)
    }
    return parsed.data
  })
}

export async function writeDesktopSettings(
  settingsPath: string,
  settings: DesktopSettings,
): Promise<DesktopSettings> {
  const parsed = desktopSettingsSchema.parse(settings)
  return withSettingsTransaction(settingsPath, async () => {
    await persistDesktopSettings(settingsPath, parsed)
    return parsed
  })
}

async function persistDesktopSettings(
  settingsPath: string,
  settings: DesktopSettings,
): Promise<void> {
  const directory = path.dirname(settingsPath)
  const temporaryPath = `${settingsPath}.${randomUUID()}.tmp`
  const backupPath = `${settingsPath}.bak`
  await mkdir(directory, { recursive: true })
  await restoreSettingsBackup(settingsPath)

  try {
    const temporary = await open(temporaryPath, "wx", 0o600)
    try {
      await temporary.writeFile(`${JSON.stringify(settings, null, 2)}\n`, "utf8")
      await temporary.sync()
    } finally {
      await temporary.close()
    }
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

    await syncDirectory(directory)
    if (previousSettingsMoved) {
      await rm(backupPath, { force: true })
      await syncDirectory(directory)
    }
  } catch (error) {
    await rm(temporaryPath, { force: true })
    throw error
  }
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT"
}

function hasLegacyMtraceServiceKey(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.hasOwn(value, "mtraceServiceKey")
  )
}

async function pathExists(filePath: string): Promise<boolean> {
  return access(filePath).then(
    () => true,
    () => false,
  )
}

async function removeStaleSettingsBackup(settingsPath: string): Promise<void> {
  const backupPath = `${settingsPath}.bak`
  if (!(await pathExists(backupPath))) return
  await rm(backupPath, { force: true })
  await syncDirectory(path.dirname(settingsPath))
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

async function syncDirectory(directory: string): Promise<void> {
  try {
    const handle = await open(directory, "r")
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "EINVAL" || error.code === "EISDIR" || error.code === "EPERM")
    ) {
      return
    }
    throw error
  }
}

async function withSettingsTransaction<Result>(
  settingsPath: string,
  operation: () => Promise<Result>,
): Promise<Result> {
  const previous = settingsTransactions.get(settingsPath) ?? Promise.resolve()
  const gate = Promise.withResolvers<void>()
  const current = previous.then(() => gate.promise)
  settingsTransactions.set(settingsPath, current)
  await previous
  try {
    return await operation()
  } finally {
    gate.resolve()
    if (settingsTransactions.get(settingsPath) === current) {
      settingsTransactions.delete(settingsPath)
    }
  }
}
