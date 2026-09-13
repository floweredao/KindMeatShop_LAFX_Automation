import { makeEditableLafxTestFixture } from "./lafx-test-fixture.ts"

export function lafxString(value: string): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xfe, 0xff, value.length]),
    Buffer.from(value, "utf16le"),
  ])
}

export function vendorEntity(name: string, content: string, bounds: readonly number[]): Buffer {
  const prefix = Buffer.alloc(8)
  prefix.writeUInt32LE(2)
  prefix.writeUInt32LE(3, 4)
  const geometry = Buffer.alloc(41)
  bounds.forEach((value, index) => {
    geometry.writeDoubleLE(value, 9 + index * 8)
  })
  return Buffer.concat([prefix, lafxString(name), lafxString(content), geometry])
}

/** Synthetic EAN-13 container; no real label payload is included. */
export function barcodeFixture(): Buffer {
  const digits = "1234567890128"
  const entity = vendorEntity("barcode02", digits, [12, 264, 108, 312])
  const settings = Buffer.alloc(349)
  entity.subarray(entity.length - 41).copy(settings)
  for (const offset of [41, 89, 93, 182, 186, 190, 317]) lafxString("").copy(settings, offset)
  settings.writeUInt32LE(16, 109)
  settings.writeUInt32LE(13, 129)
  lafxString("Arial").copy(settings, 222)
  lafxString("barcode01").copy(settings, 295)
  settings.writeUInt32LE(3, 341)
  settings.writeUInt32LE(4, 345)
  const children = [digits, digits.slice(0, 1), digits.slice(1, 7), digits.slice(7)].map(
    (content, index) => {
      const child = vendorEntity(
        "",
        content,
        index === 0 ? [62, 303, 62, 303] : [12 + index * 10, 303, 18 + index * 10, 313],
      )
      const payload = Buffer.alloc(index === 3 ? 308 : 262)
      child.subarray(child.length - 41).copy(payload)
      for (const offset of [41, 89, 93]) lafxString("").copy(payload, offset)
      lafxString("asc_vector").copy(payload, 145)
      payload.writeFloatLE(8, 169)
      lafxString("text01").copy(payload, 234)
      payload.writeUInt32LE(index === 0 ? 1 : 0, 250)
      payload.writeUInt32LE(0xffffffff, 254)
      if (index < 3) payload.writeUInt32LE(4, 258)
      else {
        payload.writeUInt32LE(4, 274)
        payload.writeUInt32LE(4, 298)
        payload.writeUInt8(1, 302)
        payload.writeUInt32LE(1152, 303)
      }
      return Buffer.concat([child.subarray(0, child.length - 41), payload])
    },
  )
  return Buffer.concat([entity.subarray(0, entity.length - 41), settings, ...children])
}

export function austrianFixture(): Buffer {
  const fields = [
    vendorEntity("text01", "2022..07.12", [30, 248, 97, 259]),
    vendorEntity("text02", "2023.01.08", [133, 248, 196, 259]),
    vendorEntity("text03", "Synthetic product", [9, 39, 211, 57]),
    vendorEntity("text04", "500g", [161, 282, 205, 297]),
    vendorEntity("multiline text01", "Synthetic protected declaration", [5, 61, 233, 137]),
    vendorEntity("multiline text02", "Synthetic protected notice", [5, 155, 217, 208]),
    vendorEntity("text06", "Synthetic protected footer", [6, 230, 179, 238]),
    vendorEntity("text07", "이력번호:123456789012", [10, 140, 153, 150]),
    vendorEntity("rectangle01", "", [7, 138, 224, 153]),
    barcodeFixture(),
    vendorEntity("text08", "Synthetic protected warning", [7, 217, 213, 223]),
  ]
  return Buffer.concat([makeEditableLafxTestFixture().subarray(0, 320), ...fields])
}
