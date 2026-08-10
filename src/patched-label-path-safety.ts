import { realpath } from "node:fs/promises"
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path"

function isMissingPathError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT"
}

export async function canonicalizePotentialPath(path: string): Promise<string> {
  let cursor = resolve(path)
  const missingSegments: string[] = []
  while (true) {
    try {
      return resolve(await realpath(cursor), ...missingSegments)
    } catch (error) {
      if (!isMissingPathError(error)) {
        throw error
      }
      const parent = dirname(cursor)
      if (parent === cursor) {
        throw error
      }
      missingSegments.unshift(basename(cursor))
      cursor = parent
    }
  }
}

export function pathIsWithin(rootPath: string, targetPath: string): boolean {
  const difference = relative(rootPath, targetPath)
  return (
    difference === "" ||
    (!isAbsolute(difference) && difference !== ".." && !difference.startsWith(`..${sep}`))
  )
}

export function pathsOverlap(firstPath: string, secondPath: string): boolean {
  return pathIsWithin(firstPath, secondPath) || pathIsWithin(secondPath, firstPath)
}
