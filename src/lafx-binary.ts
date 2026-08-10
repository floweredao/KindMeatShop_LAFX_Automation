export type LafxStringRecord = {
  readonly endOffset: number
  readonly offset: number
  readonly value: string
}

export type LafxBounds = {
  readonly bottom: number
  readonly left: number
  readonly right: number
  readonly top: number
}

export function readLafxStringAt(bytes: Buffer, offset: number): LafxStringRecord | null {
  if (
    offset < 0 ||
    offset + 4 > bytes.length ||
    bytes.readUInt8(offset) !== 0xff ||
    bytes.readUInt8(offset + 1) !== 0xfe ||
    bytes.readUInt8(offset + 2) !== 0xff
  ) {
    return null
  }
  const contentOffset = offset + 4
  const endOffset = contentOffset + bytes.readUInt8(offset + 3) * 2
  if (endOffset > bytes.length) {
    return null
  }
  return {
    endOffset,
    offset,
    value: bytes.subarray(contentOffset, endOffset).toString("utf16le"),
  }
}

export function readLafxStrings(
  bytes: Buffer,
  maximumRecords: number,
): readonly LafxStringRecord[] | null {
  const records: LafxStringRecord[] = []
  let offset = 0
  while (offset + 4 <= bytes.length) {
    const record = readLafxStringAt(bytes, offset)
    if (record === null) {
      offset += 1
      continue
    }
    if (records.length >= maximumRecords) {
      return null
    }
    records.push(record)
    offset = record.endOffset
  }
  return records
}

export function readLafxUInt32(bytes: Buffer, offset: number): number | null {
  return offset >= 0 && offset + 4 <= bytes.length ? bytes.readUInt32LE(offset) : null
}

export function readLafxBounds(bytes: Buffer, offset: number): LafxBounds | null {
  if (offset < 0 || offset + 32 > bytes.length) {
    return null
  }
  const bounds = {
    bottom: bytes.readDoubleLE(offset + 24),
    left: bytes.readDoubleLE(offset),
    right: bytes.readDoubleLE(offset + 16),
    top: bytes.readDoubleLE(offset + 8),
  }
  return Object.values(bounds).every(Number.isFinite) ? bounds : null
}

export function countLafxJpegImages(bytes: Buffer, maximumImages: number): number | null {
  const startMarker = Buffer.from([0xff, 0xd8, 0xff])
  const endMarker = Buffer.from([0xff, 0xd9])
  let count = 0
  let searchOffset = 0
  while (searchOffset < bytes.length) {
    const start = bytes.indexOf(startMarker, searchOffset)
    if (start < 0) {
      return count
    }
    const end = bytes.indexOf(endMarker, start + startMarker.length)
    if (end < 0) {
      return count
    }
    count += 1
    if (count > maximumImages) {
      return null
    }
    searchOffset = end + endMarker.length
  }
  return count
}
