import { constants, type Stats } from "node:fs"
import { lstat, open } from "node:fs/promises"

export type BoundedFileReadResult =
  | { readonly bytes: Buffer; readonly ok: true }
  | { readonly ok: false; readonly reason: "changed" | "too_large" | "unreadable" }

function metadataChanged(before: Stats, after: Stats): boolean {
  return (
    before.size !== after.size ||
    before.dev !== after.dev ||
    before.ino !== after.ino ||
    before.mtimeMs !== after.mtimeMs ||
    before.ctimeMs !== after.ctimeMs
  )
}

export async function readRegularFileWithinLimit(
  path: string,
  maximumBytes: number,
): Promise<BoundedFileReadResult> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  } catch (error) {
    if (error instanceof Error) {
      return { ok: false, reason: "unreadable" }
    }
    throw error
  }

  try {
    const before = await handle.stat()
    if (!before.isFile()) {
      return { ok: false, reason: "changed" }
    }
    if (before.size > maximumBytes) {
      return { ok: false, reason: "too_large" }
    }

    const bytes = Buffer.allocUnsafe(before.size)
    let offset = 0
    while (offset < bytes.byteLength) {
      const read = await handle.read(bytes, offset, bytes.byteLength - offset, offset)
      if (read.bytesRead === 0) {
        return { ok: false, reason: "changed" }
      }
      offset += read.bytesRead
    }
    const extra = Buffer.allocUnsafe(1)
    const trailing = await handle.read(extra, 0, 1, offset)
    const after = await handle.stat()
    const currentPath = await lstat(path)
    if (
      trailing.bytesRead !== 0 ||
      metadataChanged(before, after) ||
      currentPath.isSymbolicLink() ||
      !currentPath.isFile() ||
      currentPath.size !== after.size ||
      currentPath.dev !== after.dev ||
      currentPath.ino !== after.ino
    ) {
      return { ok: false, reason: "changed" }
    }
    return { bytes, ok: true }
  } catch (error) {
    if (error instanceof Error) {
      return { ok: false, reason: "unreadable" }
    }
    throw error
  } finally {
    await handle.close()
  }
}
