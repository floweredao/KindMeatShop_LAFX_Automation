import { readLafxStrings } from "./lafx-binary.ts"

/** Read only declared origin fields, never product/seller text or a folder name. */
export function readLabelOrigin(bytes: Buffer): string | null {
  const declarations = (readLafxStrings(bytes, 10_000) ?? [])
    .flatMap((record) => record.value.normalize("NFKC").split(/[\r\n]+/u))
    .flatMap((line) => {
      const heading = line.match(/^\s*원\s*산\s*지\s*(및\s*제품의\s*유형\s*)?:\s*(.+)$/u)
      if (heading === null) return []
      const value = heading[1] === undefined ? heading[2] : heading[2]?.split("/")[0]
      return value === undefined || value.trim() === "" ? [] : [value.trim()]
    })
  // Retaining all declarations lets compatibility reject contradictory evidence.
  return declarations.length === 0 ? null : [...new Set(declarations)].join(" / ")
}
