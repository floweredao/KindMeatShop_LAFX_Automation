type SetLoginItemSettings = (settings: { readonly openAtLogin: boolean }) => void

export function applyWindowsStartupRegistration(
  platform: NodeJS.Platform,
  openAtLogin: boolean,
  setLoginItemSettings: SetLoginItemSettings,
): void {
  if (platform === "win32") {
    setLoginItemSettings({ openAtLogin })
  }
}
