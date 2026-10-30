import type { DesktopExclusionEntry, DesktopLabelListResult } from "../electron/contracts.ts"

export type LabelExceptionRow =
  | { readonly kind: "active"; readonly modifiedAt?: string; readonly relativePath: string }
  | {
      readonly editedAgain: boolean
      readonly kind: "manual"
      readonly modifiedAt?: string
      readonly registeredAt: string
      readonly relativePath: string
    }

type LoadedLabelList = Extract<DesktopLabelListResult, { readonly kind: "loaded" }>

/** Only labels the operator excluded by hand are exceptions; every other listed label is active. */
export function classifyLabelExceptions(input: {
  readonly exclusions: readonly DesktopExclusionEntry[]
  readonly labelList: LoadedLabelList
}): readonly LabelExceptionRow[] {
  const modifiedByPath = new Map(
    (input.labelList.labels ?? []).map((label) => [label.relativePath, label.modifiedAt]),
  )
  const exclusionByPath = new Map(input.exclusions.map((entry) => [entry.relativePath, entry]))
  return input.labelList.relativePaths.map((relativePath): LabelExceptionRow => {
    const modifiedAt = modifiedByPath.get(relativePath)
    const exclusion = exclusionByPath.get(relativePath)
    if (exclusion !== undefined)
      return {
        editedAgain:
          modifiedAt !== undefined && Date.parse(modifiedAt) > Date.parse(exclusion.registeredAt),
        kind: "manual",
        ...(modifiedAt === undefined ? {} : { modifiedAt }),
        registeredAt: exclusion.registeredAt,
        relativePath,
      }
    return { kind: "active", ...(modifiedAt === undefined ? {} : { modifiedAt }), relativePath }
  })
}

export function labelDisplayName(relativePath: string): string {
  const fileName = relativePath.split("/").at(-1) ?? relativePath
  return fileName.replace(/\.lafx$/iu, "")
}

export function labelFolderName(relativePath: string): string | null {
  const segments = relativePath.split("/")
  return segments.length > 1 ? segments.slice(0, -1).join("/") : null
}

export function formatMonthDay(iso: string): string {
  const date = new Date(iso)
  return `${date.getMonth() + 1}월 ${date.getDate()}일`
}

export function formatMonthDayTime(iso: string): string {
  const date = new Date(iso)
  const hours = date.getHours()
  const minutes = String(date.getMinutes()).padStart(2, "0")
  return `${formatMonthDay(iso)} ${hours < 12 ? "오전" : "오후"} ${hours % 12 === 0 ? 12 : hours % 12}:${minutes}`
}
