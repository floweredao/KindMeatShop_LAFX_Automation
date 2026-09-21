import { createHash } from "node:crypto"
import { lstat, open, realpath } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import { maximumLabelFileBytes } from "./label-inventory.ts"
import type {
  ManagedDirectoryIdentity,
  ManagedImage,
  ManagedManifest,
} from "./managed-label-manifest.ts"

export class ManagedPublicationBlocked extends Error {
  override readonly name = "ManagedPublicationBlocked"
}

export function requireManaged(condition: boolean, reason: string): asserts condition {
  if (!condition) throw new ManagedPublicationBlocked(reason)
}

export function managedHash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

export async function managedDirectory(path: string): Promise<ManagedDirectoryIdentity> {
  const absolute = resolve(path)
  let cursor = absolute
  while (true) {
    const metadata = await lstat(cursor)
    requireManaged(
      metadata.isDirectory() && !metadata.isSymbolicLink(),
      `unsafe directory: ${cursor}`,
    )
    const parent = dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  const canonical = await realpath(absolute)
  const metadata = await lstat(canonical, { bigint: true })
  return { path: canonical, dev: String(metadata.dev), ino: String(metadata.ino) }
}

export async function verifyManagedDirectory(identity: ManagedDirectoryIdentity): Promise<void> {
  const current = await managedDirectory(identity.path)
  requireManaged(
    current.path === identity.path && current.dev === identity.dev && current.ino === identity.ino,
    `directory identity changed: ${identity.path}`,
  )
}

export async function managedRead(path: string, maximumBytes: number): Promise<Buffer> {
  const metadata = await lstat(path)
  requireManaged(metadata.isFile() && !metadata.isSymbolicLink(), `unsafe file: ${path}`)
  const result = await readRegularFileWithinLimit(path, maximumBytes)
  requireManaged(result.ok, `unreadable, changed, or oversized file: ${path}`)
  return result.bytes
}

export async function managedReadImage(path: string, image: ManagedImage): Promise<Buffer> {
  const bytes = await managedRead(path, maximumLabelFileBytes)
  requireManaged(
    bytes.length === image.size && managedHash(bytes) === image.sha256,
    `image hash mismatch: ${path}`,
  )
  return bytes
}

/**
 * File fsync is mandatory everywhere. Directory fsync is supported on POSIX only.
 * Windows native replacement and crash recovery require target-platform verification.
 * No Windows power-loss durability guarantee is made without directory flush support.
 */
export async function syncManagedDirectory(path: string): Promise<void> {
  if (process.platform === "win32") return
  const handle = await open(path, "r")
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

export async function writeManagedExclusive(path: string, bytes: Uint8Array): Promise<void> {
  const handle = await open(path, "wx", 0o600)
  try {
    await handle.writeFile(bytes)
    await handle.sync()
  } finally {
    await handle.close()
  }
  await syncManagedDirectory(dirname(path))
  await managedReadImage(path, { size: bytes.length, sha256: managedHash(bytes) })
}

export async function managedExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false
    throw error
  }
}

export function managedImagePath(
  operationPath: string,
  index: number,
  direction: "before" | "after",
): string {
  return join(operationPath, `${index}.${direction}.bin`)
}

export function managedTempPath(
  manifest: ManagedManifest,
  index: number,
  direction: "before" | "after",
): string {
  const label = manifest.labels[index]
  requireManaged(label !== undefined, "invalid label index")
  return join(
    dirname(join(manifest.activeRoot.path, label.relativePath)),
    `.managed-${manifest.operationId}-${index}-${direction}.tmp`,
  )
}
