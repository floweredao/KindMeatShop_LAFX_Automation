import { lstat, realpath } from "node:fs/promises"
import { extname, isAbsolute, relative, resolve, sep } from "node:path"

const loopbackHosts = new Set(["127.0.0.1", "[::1]", "localhost"])

export async function isDevelopmentQaBridgeFileSafe(
  configuredPath: string,
  projectRoot: string,
): Promise<boolean> {
  const allowedRoot = resolve(projectRoot, ".omo", "qa")
  const candidate = resolve(configuredPath)
  const candidateRelativePath = relative(allowedRoot, candidate)
  try {
    const [realProjectRoot, realAllowedRoot, realCandidate, entry] = await Promise.all([
      realpath(projectRoot),
      realpath(allowedRoot),
      realpath(candidate),
      lstat(candidate),
    ])
    const expectedRealRoot = resolve(realProjectRoot, ".omo", "qa")
    const expectedRealCandidate = resolve(expectedRealRoot, candidateRelativePath)
    return (
      realAllowedRoot === expectedRealRoot &&
      realCandidate === expectedRealCandidate &&
      entry.isFile() &&
      !entry.isSymbolicLink()
    )
  } catch {
    return false
  }
}

export function resolveDevelopmentQaBridgePath(
  configuredPath: string | undefined,
  isPackaged: boolean,
  projectRoot: string,
): string | null {
  if (isPackaged || configuredPath === undefined || !isAbsolute(configuredPath)) {
    return null
  }
  const allowedRoot = resolve(projectRoot, ".omo", "qa")
  const candidate = resolve(configuredPath)
  const difference = relative(allowedRoot, candidate)
  const insideAllowedRoot =
    difference.length > 0 &&
    difference !== ".." &&
    !isAbsolute(difference) &&
    !difference.startsWith(`..${sep}`)
  return insideAllowedRoot && extname(candidate) === ".mjs" ? candidate : null
}

export function resolveDevelopmentRendererUrl(
  configuredUrl: string | undefined,
  isPackaged: boolean,
): string | null {
  if (isPackaged || configuredUrl === undefined) {
    return null
  }

  try {
    const url = new URL(configuredUrl)
    const loopbackHttp =
      url.protocol === "http:" &&
      loopbackHosts.has(url.hostname) &&
      url.username === "" &&
      url.password === ""
    return loopbackHttp ? url.toString() : null
  } catch {
    return null
  }
}

export function isAllowedRendererNavigation(
  targetUrl: string,
  localRendererUrl: string,
  developmentUrl: string | null,
): boolean {
  try {
    const target = new URL(targetUrl)
    if (developmentUrl !== null) {
      const developmentRenderer = new URL(developmentUrl)
      return (
        target.username === "" &&
        target.password === "" &&
        developmentRenderer.username === "" &&
        developmentRenderer.password === "" &&
        target.origin === developmentRenderer.origin
      )
    }
    const localRenderer = new URL(localRendererUrl)
    return (
      target.protocol === "file:" &&
      localRenderer.protocol === "file:" &&
      target.username === localRenderer.username &&
      target.password === localRenderer.password &&
      target.host === localRenderer.host &&
      target.pathname === localRenderer.pathname
    )
  } catch {
    return false
  }
}
