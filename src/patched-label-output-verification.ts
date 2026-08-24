import { createHash } from "node:crypto"
import { lstat, readdir, rename, rm } from "node:fs/promises"
import { extname, join, relative, sep } from "node:path"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import { maximumLabelFileBytes } from "./label-inventory.ts"

type ExpectedLabel = {
  readonly bytes: Buffer
  readonly relativePath: string
}

export async function preparedDirectoryMatches(
  path: string,
  preparedLabels: readonly ExpectedLabel[],
): Promise<boolean> {
  const remaining = new Map(
    preparedLabels.map((label) => [
      label.relativePath,
      {
        sha256: createHash("sha256").update(label.bytes).digest("hex"),
        size: label.bytes.byteLength,
      },
    ]),
  )
  const directories = [path]
  while (directories.length > 0) {
    const directory = directories.pop()
    if (directory === undefined) break
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const entryPath = join(directory, entry.name)
      const metadata = await lstat(entryPath)
      if (metadata.isSymbolicLink()) return false
      if (metadata.isDirectory()) {
        directories.push(entryPath)
        continue
      }
      if (!metadata.isFile() || extname(entry.name).toLocaleLowerCase("en-US") !== ".lafx") {
        return false
      }
      const relativePath = relative(path, entryPath).split(sep).join("/")
      const expected = remaining.get(relativePath)
      if (expected === undefined || metadata.size !== expected.size) return false
      const source = await readRegularFileWithinLimit(entryPath, maximumLabelFileBytes)
      if (
        !source.ok ||
        source.bytes.byteLength !== expected.size ||
        createHash("sha256").update(source.bytes).digest("hex") !== expected.sha256
      ) {
        return false
      }
      remaining.delete(relativePath)
    }
  }
  return remaining.size === 0
}

export async function restoreArchivedDirectories(
  archivedPath: string,
  outputRoot: string,
): Promise<void> {
  const entries = await readdir(archivedPath, { withFileTypes: true })
  if (entries.some((entry) => !entry.isDirectory() || entry.isSymbolicLink())) {
    throw new Error("Archived publication contains an unsafe entry")
  }
  for (const entry of entries) {
    await rename(join(archivedPath, entry.name), join(outputRoot, entry.name))
  }
  await rm(archivedPath, { force: true, recursive: true })
}
