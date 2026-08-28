import type { LabelFile } from "./label-inventory.ts"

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

export function labelSpecies(label: LabelFile): LabelSpecies {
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
