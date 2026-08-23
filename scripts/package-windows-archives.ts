import { createHash } from "node:crypto"
import { createReadStream, createWriteStream } from "node:fs"
import { readdir, readFile, rm } from "node:fs/promises"
import { basename, join, relative, sep } from "node:path"
import { pipeline } from "node:stream/promises"
import JSZip from "jszip"
import { z } from "zod"

const PROGRAM_NAME = "KindMeatShop-LAFX-Automation" as const
const PLATFORM_NAME = "Windows-x64" as const
const RELEASE_VERSION_PATTERN = /^\d+\.\d+\.\d+$/
const ReleaseVersionSchema = z.string().regex(RELEASE_VERSION_PATTERN).brand("ReleaseVersion")
const PackageMetadataSchema = z.object({
  version: ReleaseVersionSchema,
})
const CliArgumentsSchema = z.union([z.tuple([]), z.tuple([z.literal("--help")])])
const USAGE = "Usage: bun run package:windows:archives"

export type ReleaseVersion = z.infer<typeof ReleaseVersionSchema>

type WindowsReleaseArchiveOptions = {
  readonly installerPath: string
  readonly portableDirectory: string
  readonly releaseDirectory: string
  readonly version: ReleaseVersion
}

type WindowsReleaseArchives = {
  readonly checksumManifest: string
  readonly installerArchive: string
  readonly portableArchive: string
}

export function parseReleaseVersion(value: unknown): ReleaseVersion {
  return ReleaseVersionSchema.parse(value)
}

async function collectFiles(root: string, directory = root): Promise<readonly string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const paths = await Promise.all(
    entries
      .toSorted((left, right) => left.name.localeCompare(right.name))
      .map(async (entry) => {
        const path = join(directory, entry.name)
        return entry.isDirectory() ? collectFiles(root, path) : [path]
      }),
  )
  return paths.flat()
}

async function writeZip(zip: JSZip, outputPath: string): Promise<void> {
  await rm(outputPath, { force: true })
  await pipeline(
    zip.generateNodeStream({
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
      streamFiles: true,
    }),
    createWriteStream(outputPath),
  )
}

async function sha256(path: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex")
}

export async function createWindowsReleaseArchives(
  options: WindowsReleaseArchiveOptions,
): Promise<WindowsReleaseArchives> {
  const releaseBaseName = `${PROGRAM_NAME}-v${options.version}-${PLATFORM_NAME}`
  const installerArchive = join(options.releaseDirectory, `${releaseBaseName}-Installer.zip`)
  const portableArchive = join(options.releaseDirectory, `${releaseBaseName}-Portable.zip`)

  const installerZip = new JSZip()
  installerZip.file(`${releaseBaseName}-Setup.exe`, createReadStream(options.installerPath))
  await writeZip(installerZip, installerArchive)

  const portableRoot = `${releaseBaseName}-Portable`
  const portableZip = new JSZip()
  portableZip.file(`${portableRoot}/`, null, { dir: true })
  for (const path of await collectFiles(options.portableDirectory)) {
    const archivePath = relative(options.portableDirectory, path).split(sep).join("/")
    portableZip.file(`${portableRoot}/${archivePath}`, createReadStream(path))
  }
  await writeZip(portableZip, portableArchive)

  const checksumManifest = join(options.releaseDirectory, `${releaseBaseName}-SHA256SUMS.txt`)
  await Bun.write(
    checksumManifest,
    `${await sha256(installerArchive)}  ${basename(installerArchive)}\n${await sha256(
      portableArchive,
    )}  ${basename(portableArchive)}\n`,
  )

  return { checksumManifest, installerArchive, portableArchive }
}

async function main(): Promise<void> {
  const argumentsResult = CliArgumentsSchema.safeParse(Bun.argv.slice(2))
  if (!argumentsResult.success) {
    console.error(USAGE)
    process.exitCode = 1
    return
  }
  if (argumentsResult.data[0] === "--help") {
    console.log(USAGE)
    return
  }

  const packagePath = join(import.meta.dir, "..", "package.json")
  const rawPackageMetadata: unknown = JSON.parse(await readFile(packagePath, "utf8"))
  const { version } = PackageMetadataSchema.parse(rawPackageMetadata)
  const releaseDirectory = join(import.meta.dir, "..", "release")
  const installerPath = join(
    releaseDirectory,
    `${PROGRAM_NAME}-v${version}-${PLATFORM_NAME}-Setup.exe`,
  )
  const portableDirectory = join(releaseDirectory, "win-unpacked")
  const archives = await createWindowsReleaseArchives({
    installerPath,
    portableDirectory,
    releaseDirectory,
    version,
  })

  console.log(`Created ${basename(archives.installerArchive)}`)
  console.log(`Created ${basename(archives.portableArchive)}`)
  console.log(`Created ${basename(archives.checksumManifest)}`)
}

if (import.meta.main) {
  try {
    await main()
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
