import { findHtmlClosingTagEnd, findHtmlTagEnd, parseHtmlTag } from "./html-tokenizer.ts"

const MAXIMUM_CAPTURE_TEXT_LENGTH = 16 * 1024
const MAXIMUM_RECORDS = 10_000

export type HtmlContractCell = {
  readonly kind: "td" | "th"
  readonly text: string
}

export type HtmlContractDocument = {
  readonly anchors: readonly string[]
  readonly inputs: readonly {
    readonly id: string | null
    readonly value: string | null
  }[]
  readonly tables: readonly {
    readonly caption: string | null
    readonly rows: readonly (readonly HtmlContractCell[])[]
  }[]
  readonly vol1Texts: readonly string[]
}

type TableBuilder = {
  caption: string | null
  captionText: string | null
  cell: { kind: "td" | "th"; text: string } | null
  row: HtmlContractCell[] | null
  rows: HtmlContractCell[][]
}

export function parseHtmlContract(source: string): HtmlContractDocument | null {
  const anchors: string[] = []
  const inputs: { id: string | null; value: string | null }[] = []
  const tables: { caption: string | null; rows: HtmlContractCell[][] }[] = []
  const vol1Texts: string[] = []
  let table: TableBuilder | null = null
  let spanDepth = 0
  let vol1Capture: { depth: number; text: string } | null = null
  let cursor = 0

  const appendText = (text: string): boolean => {
    if (table?.captionText !== null && table?.captionText !== undefined) {
      table.captionText += text
      if (table.captionText.length > MAXIMUM_CAPTURE_TEXT_LENGTH) return false
    }
    if (table?.cell !== null && table?.cell !== undefined) {
      table.cell.text += text
      if (table.cell.text.length > MAXIMUM_CAPTURE_TEXT_LENGTH) return false
    }
    if (vol1Capture !== null) {
      vol1Capture.text += text
      if (vol1Capture.text.length > MAXIMUM_CAPTURE_TEXT_LENGTH) return false
    }
    return true
  }

  while (cursor < source.length) {
    const tagStart = source.indexOf("<", cursor)
    if (tagStart === -1) {
      if (!appendText(source.slice(cursor))) return null
      cursor = source.length
      break
    }
    if (!appendText(source.slice(cursor, tagStart))) return null
    if (source.startsWith("<!--", tagStart)) {
      const commentEnd = source.indexOf("-->", tagStart + 4)
      if (commentEnd === -1) return null
      cursor = commentEnd + 3
      continue
    }
    const tagEnd = findHtmlTagEnd(source, tagStart + 1)
    if (tagEnd === -1) return null
    const parsedTag = parseHtmlTag(source, tagStart + 1, tagEnd)
    if (parsedTag === null) return null
    cursor = tagEnd + 1
    if (parsedTag.kind === "ignored") continue

    if (parsedTag.kind === "start" && (parsedTag.name === "script" || parsedTag.name === "style")) {
      const closingEnd = findHtmlClosingTagEnd(source, parsedTag.name, cursor)
      if (closingEnd === -1) return null
      cursor = closingEnd + 1
      continue
    }

    if (parsedTag.kind === "start") {
      const attributes = parsedTag.attributes
      switch (parsedTag.name) {
        case "a": {
          const href = attributes.get("href")
          if (href !== undefined) anchors.push(href)
          break
        }
        case "input":
          inputs.push({
            id: attributes.get("id") ?? null,
            value: attributes.get("value") ?? null,
          })
          break
        case "span": {
          spanDepth += 1
          const classes = (attributes.get("class") ?? "").split(/\s+/u)
          if (classes.includes("vol1")) {
            if (vol1Capture !== null) return null
            vol1Capture = { depth: spanDepth, text: "" }
          }
          break
        }
        case "table":
          if (table !== null) return null
          table = { caption: null, captionText: null, cell: null, row: null, rows: [] }
          break
        case "caption":
          if (table !== null) {
            if (table.caption !== null || table.captionText !== null) return null
            table.captionText = ""
          }
          break
        case "tr":
          if (table !== null) {
            if (table.row !== null || table.cell !== null) return null
            table.row = []
          }
          break
        case "td":
        case "th":
          if (table?.row !== null && table?.row !== undefined) {
            if (table.cell !== null) return null
            table.cell = { kind: parsedTag.name, text: "" }
          }
          break
      }
    } else {
      switch (parsedTag.name) {
        case "span":
          if (spanDepth <= 0) return null
          if (vol1Capture?.depth === spanDepth) {
            vol1Texts.push(vol1Capture.text)
            vol1Capture = null
          }
          spanDepth -= 1
          break
        case "caption":
          if (table?.captionText !== null && table?.captionText !== undefined) {
            table.caption = table.captionText
            table.captionText = null
          }
          break
        case "td":
        case "th":
          if (table !== null && table.cell?.kind === parsedTag.name && table.row !== null) {
            table.row.push(table.cell)
            table.cell = null
          }
          break
        case "tr":
          if (table !== null && table.row !== null && table.cell === null) {
            table.rows.push(table.row)
            table.row = null
          }
          break
        case "table":
          if (
            table === null ||
            table.captionText !== null ||
            table.cell !== null ||
            table.row !== null
          ) {
            return null
          }
          tables.push({ caption: table.caption, rows: table.rows })
          table = null
          break
      }
    }
    if (
      anchors.length > MAXIMUM_RECORDS ||
      inputs.length > MAXIMUM_RECORDS ||
      tables.length > MAXIMUM_RECORDS ||
      vol1Texts.length > MAXIMUM_RECORDS
    ) {
      return null
    }
  }

  return table === null && spanDepth === 0 && vol1Capture === null
    ? { anchors, inputs, tables, vol1Texts }
    : null
}
