import { Readable } from "node:stream"
import type JSZip from "jszip"

const MAX_ARCHIVE_ENTRIES = 512
export const MAX_ARCHIVE_ENTRY_BYTES = 16 * 1024 * 1024
export const MAX_ARCHIVE_TOTAL_BYTES = 64 * 1024 * 1024
const ZIP_CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50
const ZIP_END_SIGNATURE = 0x06054b50

export function archiveFitsDeclaredLimits(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const minimumEndOffset = Math.max(0, bytes.byteLength - 65_557)
  let endOffset = -1
  for (let offset = bytes.byteLength - 22; offset >= minimumEndOffset; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_END_SIGNATURE) {
      endOffset = offset
      break
    }
  }
  if (endOffset < 0 || endOffset + 22 > bytes.byteLength) {
    return false
  }

  const diskNumber = view.getUint16(endOffset + 4, true)
  const centralDirectoryDisk = view.getUint16(endOffset + 6, true)
  const entriesOnDisk = view.getUint16(endOffset + 8, true)
  const entryCount = view.getUint16(endOffset + 10, true)
  const centralDirectorySize = view.getUint32(endOffset + 12, true)
  const centralDirectoryOffset = view.getUint32(endOffset + 16, true)
  const commentLength = view.getUint16(endOffset + 20, true)
  if (
    diskNumber !== 0 ||
    centralDirectoryDisk !== 0 ||
    entriesOnDisk !== entryCount ||
    entryCount > MAX_ARCHIVE_ENTRIES ||
    endOffset + 22 + commentLength !== bytes.byteLength ||
    centralDirectoryOffset + centralDirectorySize > endOffset
  ) {
    return false
  }

  let cursor = centralDirectoryOffset
  let totalUncompressedBytes = 0
  for (let index = 0; index < entryCount; index += 1) {
    if (
      cursor + 46 > bytes.byteLength ||
      view.getUint32(cursor, true) !== ZIP_CENTRAL_DIRECTORY_SIGNATURE
    ) {
      return false
    }
    const uncompressedBytes = view.getUint32(cursor + 24, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const extraLength = view.getUint16(cursor + 30, true)
    const entryCommentLength = view.getUint16(cursor + 32, true)
    totalUncompressedBytes += uncompressedBytes
    if (
      uncompressedBytes === 0xffffffff ||
      uncompressedBytes > MAX_ARCHIVE_ENTRY_BYTES ||
      totalUncompressedBytes > MAX_ARCHIVE_TOTAL_BYTES
    ) {
      return false
    }
    cursor += 46 + nameLength + extraLength + entryCommentLength
  }
  return cursor === centralDirectoryOffset + centralDirectorySize
}

export function readArchiveEntryWithinLimit(
  entry: JSZip.JSZipObject,
  maximumBytes: number,
  collectBytes: boolean,
): Promise<{ readonly byteLength: number; readonly bytes: Buffer | null } | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    const stream = entry.nodeStream("nodebuffer")
    let byteLength = 0
    let settled = false
    stream.on("data", (chunk: unknown) => {
      if (settled) {
        return
      }
      if (!ArrayBuffer.isView(chunk)) {
        settled = true
        if (stream instanceof Readable) {
          stream.destroy()
        } else {
          stream.pause()
        }
        reject(new TypeError("Unexpected XLSX archive stream chunk"))
        return
      }
      byteLength += chunk.byteLength
      if (byteLength > maximumBytes) {
        settled = true
        if (stream instanceof Readable) {
          stream.destroy()
        } else {
          stream.pause()
        }
        resolve(null)
        return
      }
      if (collectBytes) {
        chunks.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))
      }
    })
    stream.on("error", (error: unknown) => {
      if (!settled) {
        settled = true
        reject(error)
      }
    })
    stream.on("end", () => {
      if (!settled) {
        settled = true
        resolve({
          byteLength,
          bytes: collectBytes ? Buffer.concat(chunks, byteLength) : null,
        })
      }
    })
  })
}

export async function archiveStreamsFitLimits(archive: JSZip): Promise<boolean> {
  let totalUncompressedBytes = 0
  for (const entry of Object.values(archive.files)) {
    if (entry.dir) {
      continue
    }
    const remainingBudget = MAX_ARCHIVE_TOTAL_BYTES - totalUncompressedBytes
    const inspected = await readArchiveEntryWithinLimit(
      entry,
      Math.min(MAX_ARCHIVE_ENTRY_BYTES, remainingBudget),
      false,
    )
    if (inspected === null) {
      return false
    }
    totalUncompressedBytes += inspected.byteLength
  }
  return true
}
