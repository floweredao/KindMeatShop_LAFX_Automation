import type { Temporal } from "@js-temporal/polyfill"

export const LABEL_DATE_POLICY = {
  cold: "cold",
  standard: "standard",
} as const

export type LabelDatePolicy = (typeof LABEL_DATE_POLICY)[keyof typeof LABEL_DATE_POLICY]

function pathSegments(path: string): readonly string[] {
  return path
    .normalize("NFKC")
    .split(/[\\/]+/u)
    .filter((segment) => segment.length > 0)
}

export function isColdStorageLabelPath(sourceRootPath: string, relativePath: string): boolean {
  return [...pathSegments(sourceRootPath), ...pathSegments(relativePath)].includes("냉장")
}

export function calculateDateOnlyExpiry(
  manufacturingDate: Temporal.PlainDate,
  policy: LabelDatePolicy,
): Temporal.PlainDate {
  return policy === LABEL_DATE_POLICY.cold
    ? manufacturingDate.add({ days: 6 })
    : manufacturingDate.add({ months: 6 }, { overflow: "constrain" })
}
