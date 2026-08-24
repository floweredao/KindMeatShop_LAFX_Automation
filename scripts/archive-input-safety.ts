import { constants, type Stats } from "node:fs"
import { lstat, open, readdir, realpath } from "node:fs/promises"
import { join, relative, sep } from "node:path"
import { Readable } from "node:stream"
import { pathIsWithin } from "../src/patched-label-path-safety.ts"

const maximumArchiveBytes = 1024 * 1024 * 1024
const maximumArchiveDepth = 32
const maximumArchiveEntries = 8192
const maximumArchiveFileBytes = 512 * 1024 * 1024
const maximumArchiveFiles = 4096

export type VerifiedArchiveFile = {
  readonly archiveName: string
  readonly metadata: Stats
  readonly path: string
}

type ArchiveBudget = {
  bytes: number
  entries: number
  files: number
}

function metadataMatches(expected: Stats, current: Stats): boolean {
  return (
    expected.dev === current.dev &&
    expected.ino === current.ino &&
    expected.size === current.size &&
    expected.mtimeMs === current.mtimeMs &&
    expected.ctimeMs === current.ctimeMs
  )
}

async function collectDirectory(
  root: string,
  directory: string,
  budget: ArchiveBudget,
): Promise<readonly VerifiedArchiveFile[]> {
  const collected: VerifiedArchiveFile[] = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    budget.entries += 1
    if (budget.entries > maximumArchiveEntries) {
      throw new Error("Archive entry budget exceeded")
    }
    const entryPath = join(directory, entry.name)
    const metadata = await lstat(entryPath)
    if (metadata.isSymbolicLink()) {
      throw new Error(`Archive input contains a symbolic link: ${entryPath}`)
    }
    const canonicalPath = await realpath(entryPath)
    if (!pathIsWithin(root, canonicalPath)) {
      throw new Error(`Archive input escapes its root: ${entryPath}`)
    }
    const archiveName = relative(root, canonicalPath).split(sep).join("/")
    const depth = archiveName.split("/").length
    if (depth > maximumArchiveDepth) {
      throw new Error(`Archive path depth exceeds its budget: ${entryPath}`)
    }
    if (metadata.isDirectory()) {
      collected.push(...(await collectDirectory(root, canonicalPath, budget)))
      continue
    }
    if (!metadata.isFile()) {
      throw new Error(`Archive input contains an unsupported entry: ${entryPath}`)
    }
    budget.files += 1
    budget.bytes += metadata.size
    if (
      budget.files > maximumArchiveFiles ||
      metadata.size > maximumArchiveFileBytes ||
      budget.bytes > maximumArchiveBytes
    ) {
      throw new Error("Archive file budget exceeded")
    }
    collected.push({ archiveName, metadata, path: canonicalPath })
  }
  return collected
}

export async function collectVerifiedArchiveFiles(
  rootPath: string,
): Promise<readonly VerifiedArchiveFile[]> {
  const rootMetadata = await lstat(rootPath)
  if (rootMetadata.isSymbolicLink() || !rootMetadata.isDirectory()) {
    throw new Error(`Archive root is not a real directory: ${rootPath}`)
  }
  const root = await realpath(rootPath)
  return collectDirectory(root, root, { bytes: 0, entries: 0, files: 0 })
}

export async function inspectVerifiedArchiveFile(
  filePath: string,
  archiveName: string,
): Promise<VerifiedArchiveFile> {
  const metadata = await lstat(filePath)
  if (metadata.isSymbolicLink() || !metadata.isFile() || metadata.size > maximumArchiveFileBytes) {
    throw new Error(`Archive input is not a bounded regular file: ${filePath}`)
  }
  return { archiveName, metadata, path: await realpath(filePath) }
}

export function verifiedArchiveFileStream(file: VerifiedArchiveFile): Readable {
  return Readable.from(
    (async function* () {
      const handle = await open(file.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
      try {
        const before = await handle.stat()
        if (!before.isFile() || !metadataMatches(file.metadata, before)) {
          throw new Error(`Archive input changed before reading: ${file.path}`)
        }
        let bytesRead = 0
        if (before.size > 0) {
          for await (const chunk of handle.createReadStream({
            autoClose: false,
            end: before.size - 1,
          })) {
            const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            bytesRead += bytes.byteLength
            yield bytes
          }
        }
        const after = await handle.stat()
        const currentPath = await lstat(file.path)
        if (
          bytesRead !== before.size ||
          !metadataMatches(before, after) ||
          currentPath.isSymbolicLink() ||
          !metadataMatches(after, currentPath)
        ) {
          throw new Error(`Archive input changed while reading: ${file.path}`)
        }
      } finally {
        await handle.close()
      }
    })(),
  )
}
