import type { LabelFile } from "./label-inventory.ts"
import { readLafxStrings } from "./lafx-binary.ts"
import { locateLafxHistoryNumber } from "./lafx-editable-fields.ts"

export type LabelSpecies = "beef" | "conflict" | "pork" | "unknown"

function normalizeKey(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/gu, "").toLocaleLowerCase("ko-KR")
}

function pathSegments(path: string): readonly string[] {
  return path
    .normalize("NFKC")
    .split(/[\\/]+/u)
    .filter((segment) => segment.length > 0)
}

export function inventoryCategorySpecies(category: string): Exclude<LabelSpecies, "conflict"> {
  switch (normalizeKey(category)) {
    case "소고기":
    case "수입소고기":
      return "beef"
    case "돼지고기":
    case "수입돼지고기":
      return "pork"
    default:
      return "unknown"
  }
}

/** Product declarations and domestic number types are stronger evidence than folder names. */
export function readLabelSpecies(bytes: Buffer): LabelSpecies {
  const declarations = (readLafxStrings(bytes, 10_000) ?? [])
    .flatMap((record) => record.value.split(/[\r\n]+/u))
    .map(normalizeKey)
    .filter((line) =>
      /^(?:제품명:|식육의?(?:종류|등급)(?:및함량)?:|한우|한돈|소고기|쇠고기|돼지고기)/u.test(line),
    )
  const history = historyNumberSpecies(locateLafxHistoryNumber(bytes) ?? "")
  const hasBeef =
    declarations.some((line) => /소고기|쇠고기|한우|육우/u.test(line)) || history === "beef"
  const hasPork = declarations.some((line) => /돼지|한돈/u.test(line)) || history === "pork"
  return hasBeef && hasPork ? "conflict" : hasBeef ? "beef" : hasPork ? "pork" : "unknown"
}

export function labelSpecies(label: LabelFile): LabelSpecies {
  if (label.contentSpecies !== undefined && label.contentSpecies !== "unknown") {
    return label.contentSpecies
  }
  return labelFolderSpecies(label)
}

/** Keep the existing folder-based identity stable for already recorded fallback labels. */
export function labelFolderSpecies(label: LabelFile): LabelSpecies {
  const segments = pathSegments(label.relativePath)
  const hasBeef = segments.includes("소고기")
  const hasPork = segments.includes("돼지고기")
  if (hasBeef && hasPork) {
    return "conflict"
  }
  if (hasBeef) {
    return "beef"
  }
  if (hasPork) {
    return "pork"
  }
  if (segments.includes("냉장") && normalizeKey(label.partName) === "앞다리살") {
    return "pork"
  }
  return "unknown"
}

function historyNumberSpecies(history: string): Exclude<LabelSpecies, "conflict"> {
  const normalized = history.normalize("NFKC").toUpperCase().replace(/[-\s]/gu, "")
  if (/^(?:0\d{11}|(?:L|LOT)0\d{1,26})$/u.test(normalized)) return "beef"
  if (/^(?:1\d{11}|(?:L|LOT)1\d{1,26})$/u.test(normalized)) return "pork"
  return "unknown"
}

export function historyMatchesLabelSpecies(label: LabelFile, history: string): boolean {
  const species = labelSpecies(label)
  const historySpecies = historyNumberSpecies(history)
  return (
    species !== "conflict" &&
    (species === "unknown" || historySpecies === "unknown" || species === historySpecies)
  )
}
