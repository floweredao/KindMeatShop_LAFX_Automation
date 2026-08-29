const MAXIMUM_ATTRIBUTE_VALUE_LENGTH = 4096

export type ParsedHtmlTag =
  | { readonly kind: "end"; readonly name: string }
  | { readonly kind: "ignored" }
  | {
      readonly attributes: ReadonlyMap<string, string>
      readonly kind: "start"
      readonly name: string
    }

export function parseHtmlTag(source: string, start: number, end: number): ParsedHtmlTag | null {
  let cursor = start
  while (cursor < end && isWhitespace(source[cursor] ?? "")) cursor += 1
  if (cursor >= end || source[cursor] === "!" || source[cursor] === "?") {
    return { kind: "ignored" }
  }
  const closing = source[cursor] === "/"
  if (closing) cursor += 1
  const nameStart = cursor
  while (cursor < end && isNameCharacter(source[cursor] ?? "")) cursor += 1
  if (cursor === nameStart) return null
  const name = source.slice(nameStart, cursor).toLowerCase()
  if (closing) {
    while (cursor < end && isWhitespace(source[cursor] ?? "")) cursor += 1
    return cursor === end ? { kind: "end", name } : null
  }
  const attributes = parseAttributes(source, cursor, end)
  return attributes === null ? null : { attributes, kind: "start", name }
}

export function findHtmlTagEnd(source: string, start: number): number {
  let quote: '"' | "'" | null = null
  for (let cursor = start; cursor < source.length; cursor += 1) {
    const character = source[cursor]
    if (quote === null && (character === '"' || character === "'")) quote = character
    else if (quote !== null && character === quote) quote = null
    else if (quote === null && character === ">") return cursor
  }
  return -1
}

export function findHtmlClosingTagEnd(source: string, name: string, start: number): number {
  const needle = `</${name}`
  for (let offset = start; offset <= source.length - needle.length; offset += 1) {
    if (!asciiMatchesAt(source, needle, offset)) continue
    let tagEnd = offset + needle.length
    while (tagEnd < source.length && isWhitespace(source[tagEnd] ?? "")) tagEnd += 1
    if (source[tagEnd] === ">") return tagEnd
  }
  return -1
}

function parseAttributes(
  source: string,
  start: number,
  end: number,
): ReadonlyMap<string, string> | null {
  const attributes = new Map<string, string>()
  let cursor = start
  while (cursor < end) {
    while (cursor < end && isWhitespace(source[cursor] ?? "")) cursor += 1
    if (cursor >= end || source[cursor] === "/") break
    const nameStart = cursor
    while (cursor < end && isNameCharacter(source[cursor] ?? "")) cursor += 1
    if (cursor === nameStart) return null
    const name = source.slice(nameStart, cursor).toLowerCase()
    if (attributes.has(name)) return null
    while (cursor < end && isWhitespace(source[cursor] ?? "")) cursor += 1
    let value = ""
    if (source[cursor] === "=") {
      cursor += 1
      while (cursor < end && isWhitespace(source[cursor] ?? "")) cursor += 1
      const quote = source[cursor]
      if (quote === '"' || quote === "'") {
        cursor += 1
        const valueStart = cursor
        while (cursor < end && source[cursor] !== quote) cursor += 1
        if (cursor >= end) return null
        value = source.slice(valueStart, cursor)
        cursor += 1
      } else {
        const valueStart = cursor
        while (cursor < end && !isWhitespace(source[cursor] ?? "") && source[cursor] !== "/") {
          cursor += 1
        }
        value = source.slice(valueStart, cursor)
      }
    }
    if (value.length > MAXIMUM_ATTRIBUTE_VALUE_LENGTH) return null
    attributes.set(name, value)
  }
  return attributes
}

function isNameCharacter(value: string): boolean {
  const code = value.charCodeAt(0)
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    value === ":" ||
    value === "_" ||
    value === "." ||
    value === "-"
  )
}

function asciiLowerCode(code: number): number {
  return code >= 65 && code <= 90 ? code + 32 : code
}

function asciiMatchesAt(source: string, needle: string, offset: number): boolean {
  for (let index = 0; index < needle.length; index += 1) {
    if (asciiLowerCode(source.charCodeAt(offset + index)) !== needle.charCodeAt(index)) {
      return false
    }
  }
  return true
}

function isWhitespace(value: string): boolean {
  return value === " " || value === "\n" || value === "\r" || value === "\t" || value === "\f"
}
