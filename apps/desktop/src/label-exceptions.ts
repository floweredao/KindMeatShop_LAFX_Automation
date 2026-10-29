import type {
  DesktopAutoExceptionRelease,
  DesktopExclusionEntry,
  DesktopLabelListResult,
} from "../electron/contracts.ts"

export const autoExceptionDays = 60
const dayMilliseconds = 24 * 60 * 60 * 1000

export type LabelExceptionRow =
  | { readonly kind: "active"; readonly modifiedAt?: string; readonly relativePath: string }
  | {
      readonly editedAgain: boolean
      readonly kind: "manual"
      readonly modifiedAt?: string
      readonly registeredAt: string
      readonly relativePath: string
    }
  | { readonly kind: "auto"; readonly modifiedAt: string; readonly relativePath: string }

type LoadedLabelList = Extract<DesktopLabelListResult, { readonly kind: "loaded" }>

/**
 * Manual exceptions win; otherwise a label untouched for 60 days is an exception unless the
 * operator released it at exactly its current modification time.
 */
export function classifyLabelExceptions(input: {
  readonly exclusions: readonly DesktopExclusionEntry[]
  readonly labelList: LoadedLabelList
  readonly now: number
  readonly releases: readonly DesktopAutoExceptionRelease[]
}): readonly LabelExceptionRow[] {
  const modifiedByPath = new Map(
    (input.labelList.labels ?? []).map((label) => [label.relativePath, label.modifiedAt]),
  )
  const exclusionByPath = new Map(input.exclusions.map((entry) => [entry.relativePath, entry]))
  const releasedAt = new Map(input.releases.map((item) => [item.relativePath, item.modifiedAt]))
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
    if (
      modifiedAt !== undefined &&
      input.now - Date.parse(modifiedAt) >= autoExceptionDays * dayMilliseconds &&
      releasedAt.get(relativePath) !== modifiedAt
    )
      return { kind: "auto", modifiedAt, relativePath }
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
