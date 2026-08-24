import type { DesktopSettings } from "./contracts.ts"

export type SettingsPathKey =
  | "archiveDirectory"
  | "inventoryWorkbook"
  | "labelFolder"
  | "outputDirectory"

const settingsPathKeys: readonly SettingsPathKey[] = [
  "archiveDirectory",
  "inventoryWorkbook",
  "labelFolder",
  "outputDirectory",
]

export function settingsPathsAreApproved(
  current: DesktopSettings,
  next: DesktopSettings,
  approvedPaths: ReadonlyMap<SettingsPathKey, string>,
): boolean {
  return settingsPathKeys.every(
    (key) => next[key] === current[key] || approvedPaths.get(key) === next[key],
  )
}
