import { stat } from "node:fs/promises"
import path from "node:path"

async function nearestExistingPath(input: string): Promise<string | null> {
  let candidate = path.resolve(input)
  while (true) {
    try {
      await stat(candidate)
      return candidate
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") {
        return null
      }
    }
    const parent = path.dirname(candidate)
    if (parent === candidate) return null
    candidate = parent
  }
}

export async function archivePathsShareVolume(
  outputPath: string,
  archivePath: string,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  if (platform === "win32") {
    const outputRoot = path.win32.parse(outputPath).root.toLocaleLowerCase("en-US")
    const archiveRoot = path.win32.parse(archivePath).root.toLocaleLowerCase("en-US")
    return outputRoot.length > 0 && outputRoot === archiveRoot
  }
  const outputExisting = await nearestExistingPath(outputPath)
  const archiveExisting = await nearestExistingPath(archivePath)
  if (outputExisting === null || archiveExisting === null) return false
  const [outputStat, archiveStat] = await Promise.all([stat(outputExisting), stat(archiveExisting)])
  return outputStat.dev === archiveStat.dev
}
