import { join } from "node:path"
import { FuseV1Options, FuseVersion, flipFuses } from "@electron/fuses"

export const packagedFuseConfiguration = {
  version: FuseVersion.V1,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  [FuseV1Options.WasmTrapHandlers]: true,
  strictlyRequireAllFuses: true,
}

// biome-ignore lint/style/noDefaultExport: electron-builder loads afterPack from a module path.
export default async function hardenElectronFuses(context) {
  if (context.electronPlatformName !== "win32") {
    return
  }
  const executablePath = join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`)
  await flipFuses(executablePath, packagedFuseConfiguration)
}
