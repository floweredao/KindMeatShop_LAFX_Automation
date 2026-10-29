function encodeLafxString(value: string): Buffer {
  const content = Buffer.from(value, "utf16le")
  const codeUnitCount = content.byteLength / 2
  if (codeUnitCount > 0xff) {
    throw new RangeError("LAFX test string exceeds the one-byte length field")
  }
  const record = Buffer.alloc(4 + content.byteLength)
  record.writeUInt8(0xff, 0)
  record.writeUInt8(0xfe, 1)
  record.writeUInt8(0xff, 2)
  record.writeUInt8(codeUnitCount, 3)
  content.copy(record, 4)
  return record
}

type FixtureBounds = {
  readonly bottom: number
  readonly left: number
  readonly right: number
  readonly top: number
}

type FixtureTextEntity = {
  readonly bounds: FixtureBounds
  readonly content: string
  readonly fontSize?: number
  readonly name: string
}

function encodeTextEntity(entity: FixtureTextEntity): Buffer {
  const prefix = Buffer.alloc(8)
  prefix.writeUInt32LE(2, 0)
  prefix.writeUInt32LE(3, 4)
  const geometry = Buffer.alloc(41)
  geometry.writeDoubleLE(entity.bounds.left, 9)
  geometry.writeDoubleLE(entity.bounds.top, 17)
  geometry.writeDoubleLE(entity.bounds.right, 25)
  geometry.writeDoubleLE(entity.bounds.bottom, 33)
  const fontSize = Buffer.alloc(4)
  fontSize.writeFloatLE(entity.fontSize ?? 12, 0)
  return Buffer.concat([
    prefix,
    encodeLafxString(entity.name),
    encodeLafxString(entity.content),
    geometry,
    encodeLafxString("굴림"),
    fontSize,
  ])
}

function makeLafxDocument(entities: readonly FixtureTextEntity[]): Buffer {
  const prefix = Buffer.alloc(8)
  prefix.writeUInt32LE(2, 0)
  prefix.writeUInt32LE(3, 4)
  const headerContent = Buffer.concat([
    prefix,
    encodeLafxString("BIXOLON SLP-T403"),
    encodeLafxString("60.00"),
    encodeLafxString("85.00"),
  ])
  const header = Buffer.alloc(320)
  headerContent.copy(header)
  return Buffer.concat([header, ...entities.map(encodeTextEntity)])
}

export function makeLafxTestFixture(content: string): Buffer {
  return makeLafxDocument([
    {
      bounds: { bottom: 46, left: 15, right: 138, top: 28 },
      content,
      name: "text01",
    },
  ])
}

function editableEntities(
  practicalExpiry: string,
  practicalHeading = "소비 기한",
  historyNumber = "951089200145",
  printedDuration: string | null = "소비기한:제조일로부터 6개월",
): readonly FixtureTextEntity[] {
  return [
    {
      bounds: { bottom: 260, left: 18, right: 63, top: 252 },
      content: "2026.01.07",
      name: "text01",
    },
    {
      bounds: { bottom: 261, left: 99, right: 144, top: 253 },
      content: practicalExpiry,
      name: "text02",
    },
    {
      bounds: { bottom: 150, left: 10, right: 157, top: 140 },
      content: `이력번호: ${historyNumber}`,
      name: "text07",
    },
    {
      bounds: { bottom: 245, left: 16, right: 67, top: 239 },
      content: "가공(포장)년,월,일",
      name: "text10",
    },
    {
      bounds: { bottom: 245, left: 105, right: 130, top: 239 },
      content: practicalHeading,
      name: "text11",
    },
    ...(printedDuration === null
      ? []
      : [
          {
            bounds: { bottom: 200, left: 10, right: 160, top: 180 },
            content: printedDuration,
            name: "text13",
          },
        ]),
  ]
}

export function makeEditableLafxTestFixture(
  historyNumber = "951089200145",
  printedDuration = "소비기한:제조일로부터 6개월",
): Buffer {
  return makeLafxDocument(
    editableEntities("2026.07.06", "소비 기한", historyNumber, printedDuration),
  )
}

/** A valid editable label carrying an extra product text outside the editable fields. */
export function makeEditableLafxWithProductTextFixture(
  productText: string,
  historyNumber = "951089200145",
): Buffer {
  return makeLafxDocument([
    ...editableEntities("2026.07.06", "소비 기한", historyNumber, null),
    {
      bounds: { bottom: 120, left: 12, right: 150, top: 108 },
      content: productText,
      name: "text12",
    },
  ])
}

export function makeEditableLafxWithHistoryHeadingFixture(
  heading: string,
  historyNumber = "951089200145",
): Buffer {
  return makeLafxDocument(
    editableEntities("2026.07.06", "소비 기한", historyNumber).map((entity) =>
      entity.name === "text07" ? { ...entity, content: `${heading}:${historyNumber}` } : entity,
    ),
  )
}

export function makeDateEditableLafxTestFixture(): Buffer {
  return makeLafxDocument(
    editableEntities("2026.07.06").filter((entity) => !entity.content.startsWith("이력번호:")),
  )
}

export function makeHistoryOnlyLafxTestFixture(historyNumber = "951089200145"): Buffer {
  return makeLafxDocument(
    editableEntities("2026.07.06", "소비 기한", historyNumber).filter((entity) =>
      entity.content.startsWith("이력번호:"),
    ),
  )
}

/** Manufacturing date 2026.01.07 with a chosen printed expiry, showing the label's period rule. */
export function makeEditableLafxWithExpiryFixture(
  practicalExpiry: string,
  printedDuration: string,
  historyNumber = "951089200145",
): Buffer {
  return makeLafxDocument(
    editableEntities(practicalExpiry, "소비 기한", historyNumber, printedDuration),
  )
}

export function makeEditableLafxWithLegacyCommaExpiryFixture(): Buffer {
  return makeLafxDocument(editableEntities("2027,02.06"))
}

export function makeEditableLafxWithPracticalHeadingFixture(heading: string): Buffer {
  return makeLafxDocument(editableEntities("2026.07.06", heading))
}

export function makeEditableLafxWithVendorGeometryFixture(): Buffer {
  return makeLafxDocument([
    ...editableEntities("2026.07.06"),
    {
      bounds: { bottom: 233, left: 0, right: 231, top: 234 },
      content: "",
      name: "line02",
    },
    {
      bounds: { bottom: 120, left: 356, right: 373, top: 110 },
      content: "Text object",
      name: "text05",
    },
  ])
}

/**
 * The editable label after staff retyped both dates in Label Artist-II and saved it again:
 * the date boxes moved and resized (the expiry now overlaps its heading), one date font shrank, a style byte of a date object and
 * a header byte were rewritten. Every printed text other than the dates is unchanged.
 */
export function makeHandEditedLafxFixture(historyNumber = "951089200145"): Buffer {
  const document = makeLafxDocument(
    editableEntities("2027.04.26", "소비 기한", historyNumber).map((entity) => {
      if (entity.name === "text01")
        return {
          ...entity,
          bounds: { bottom: 262, left: 20, right: 69, top: 253 },
          content: "2026.10.27",
          fontSize: 11,
        }
      if (entity.name === "text02")
        return { ...entity, bounds: { bottom: 262, left: 97, right: 149, top: 243 } }
      return entity
    }),
  )
  // Label Artist-II rewrites header metadata and object style flags on every save.
  document[300] = 0x01
  const dateName = document.indexOf(encodeLafxString("text01"))
  const dateContent = dateName + encodeLafxString("text01").length
  const styleByte = dateContent + encodeLafxString("2026.10.27").length + 2
  document[styleByte] = 0x01
  return document
}
