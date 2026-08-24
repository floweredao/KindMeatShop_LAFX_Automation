export const packagedFuseConfiguration: Readonly<Record<string, boolean | number>>

type ElectronBuilderContext = {
  readonly appOutDir: string
  readonly electronPlatformName: string
  readonly packager: {
    readonly appInfo: {
      readonly productFilename: string
    }
  }
}

// biome-ignore lint/style/noDefaultExport: Describes electron-builder's required default hook.
export default function hardenElectronFuses(context: ElectronBuilderContext): Promise<void>
