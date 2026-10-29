import type { InventoryRow } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"
import { inventoryCategorySpecies, type LabelSpecies } from "./label-species.ts"
import {
  normalizedIdentityText,
  normalizedProductName,
  productOriginsCompatible,
} from "./normalized-product-name.ts"

export type InventoryProductIdentity = {
  readonly category: string
  readonly origin: string
  readonly productName: string
}

export type ProductMappingBinding = {
  readonly mode?: "explicit_product_link"
  readonly workspaceId?: string
  readonly label: {
    readonly partName: string
    readonly relativePath?: string
    readonly species: Exclude<LabelSpecies, "conflict">
  }
  readonly target: InventoryProductIdentity
}

export type MappingRequired = {
  readonly candidates: readonly InventoryProductIdentity[]
  readonly candidateDetails: readonly {
    readonly identity: InventoryProductIdentity
    readonly historyNumbers: readonly string[]
    readonly sourceRows: readonly number[]
  }[]
  readonly normalizedName: string
  readonly reason: "no_exact_match" | "multiple_products" | "binding_unavailable"
  readonly partName: string
  readonly relativePath: string
  readonly species: Exclude<LabelSpecies, "conflict">
}

export type InventoryCandidateSelection =
  | { readonly inventories: readonly InventoryRow[]; readonly kind: "selected" }
  | { readonly kind: "no_candidate" }
  | { readonly kind: "mapping_required"; readonly mapping: MappingRequired }

export function productMappingLabelKey(binding: ProductMappingBinding["label"]): string {
  return binding.relativePath === undefined
    ? `${binding.species}\u0000${normalizedIdentityText(binding.partName)}`
    : `path:${binding.relativePath}`
}

export function inventoryProductIdentityKey(identity: InventoryProductIdentity): string {
  return [
    normalizedIdentityText(identity.category),
    normalizedProductName(identity.productName),
    normalizedIdentityText(identity.origin),
  ].join("\u0000")
}

export function productIdentityMatches(
  first: InventoryProductIdentity,
  second: InventoryProductIdentity,
): boolean {
  return inventoryProductIdentityKey(first) === inventoryProductIdentityKey(second)
}

function compatible(label: LabelFile, species: LabelSpecies, product: InventoryRow): boolean {
  const categorySpecies = inventoryCategorySpecies(product.category)
  const declaredSpecies = /한우|육우|소고기|쇠고기/u.test(label.partName)
    ? "beef"
    : /한돈|돼지/u.test(label.partName)
      ? "pork"
      : "unknown"
  return (
    species !== "conflict" &&
    (species === "unknown" || categorySpecies === "unknown" || categorySpecies === species) &&
    (declaredSpecies === "unknown" ||
      categorySpecies === "unknown" ||
      categorySpecies === declaredSpecies) &&
    productOriginsCompatible(`${label.partName} ${label.fileName}`, product, label.contentOrigin)
  )
}

function productIdentity(row: InventoryRow): InventoryProductIdentity {
  return { category: row.category, origin: row.origin, productName: row.productName }
}

function productGroups(rows: readonly InventoryRow[]): readonly (readonly InventoryRow[])[] {
  const groups = new Map<string, InventoryRow[]>()
  for (const row of rows) {
    const key = inventoryProductIdentityKey(row)
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** Resolve product identity first; retain every distinct lot for provider verification later. */
export function selectInventoryCandidate(
  label: LabelFile,
  species: LabelSpecies,
  inventory: readonly InventoryRow[],
  bindings: readonly ProductMappingBinding[],
  workspaceId?: string,
): InventoryCandidateSelection {
  const candidates = inventory.filter((row) => compatible(label, species, row))
  const normalizedName = normalizedProductName(label.partName)
  const exact = candidates.filter(
    (row) => normalizedProductName(row.productName) === normalizedName,
  )
  const explicit = bindings.filter(
    (binding) =>
      binding.mode === "explicit_product_link" &&
      workspaceId !== undefined &&
      binding.workspaceId === workspaceId &&
      binding.label.relativePath === label.relativePath,
  )
  const targets = new Set(explicit.map((binding) => inventoryProductIdentityKey(binding.target)))
  const selected =
    explicit.length > 0
      ? targets.size === 1
        ? candidates.filter((row) =>
            explicit.some((binding) => productIdentityMatches(binding.target, row)),
          )
        : []
      : exact
  const groups = productGroups(selected)
  if (explicit.length === 0 && exact.length === 0) return { kind: "no_candidate" }
  if (groups.length === 1) {
    const distinctHistories = new Map<string | null, InventoryRow>()
    for (const row of groups[0] ?? []) {
      if (!distinctHistories.has(row.historyNumber)) distinctHistories.set(row.historyNumber, row)
    }
    return { kind: "selected", inventories: [...distinctHistories.values()] }
  }
  const offered = productGroups(candidates)
  return {
    kind: "mapping_required",
    mapping: {
      candidates: offered.flatMap((group) =>
        group[0] === undefined ? [] : [productIdentity(group[0])],
      ),
      candidateDetails: offered.flatMap((group) =>
        group[0] === undefined
          ? []
          : [
              {
                identity: productIdentity(group[0]),
                historyNumbers: [
                  ...new Set(
                    group.flatMap((row) =>
                      row.historyNumber === null ? [] : [String(row.historyNumber)],
                    ),
                  ),
                ],
                sourceRows: group.map((row) => row.sourceRow),
              },
            ],
      ),
      normalizedName,
      reason: explicit.length > 0 ? "binding_unavailable" : "multiple_products",
      partName: label.partName,
      relativePath: label.relativePath,
      species: species === "conflict" ? "unknown" : species,
    },
  }
}

export type InventoryHistoryChoice = {
  readonly historyNumber: string
  readonly candidateHistoryNumbers: readonly string[]
}

type VerifiedPeriod = {
  readonly startDate: { toString(): string }
  readonly endDate: { toString(): string } | null
}
export type VerifiedHistorySelection =
  | { readonly kind: "selected"; readonly historyNumber: string }
  | { readonly kind: "choice_required"; readonly historyNumbers: readonly string[] }
  | { readonly kind: "unverified"; readonly historyNumbers: readonly string[] }

/**
 * A strict latest period wins. Overlapping or tied periods are equally valid verified numbers
 * (2026-10-29 owner decision): an explicit choice still wins, otherwise the latest start date,
 * then the lowest number, is used without asking.
 */
export function selectVerifiedHistoryCandidate(
  histories: readonly string[],
  periods: ReadonlyMap<string, VerifiedPeriod>,
  choice?: InventoryHistoryChoice,
): VerifiedHistorySelection {
  const candidates = [...new Set(histories)].sort()
  if (
    candidates.length === 0 ||
    candidates.some((history) => {
      const period = periods.get(history)
      return (
        period === undefined ||
        (period.endDate !== null && period.endDate.toString() < period.startDate.toString())
      )
    })
  )
    return { kind: "unverified", historyNumbers: candidates }
  const latest = candidates.filter(
    (history) =>
      !candidates.some((competitor) => {
        if (competitor === history) return false
        const period = periods.get(history)
        const other = periods.get(competitor)
        return (
          period !== undefined &&
          other !== undefined &&
          other.startDate.toString() > (period.endDate ?? period.startDate).toString()
        )
      }),
  )
  const winner = latest[0]
  if (latest.length === 1 && winner !== undefined)
    return { kind: "selected", historyNumber: winner }
  if (
    choice !== undefined &&
    latest.includes(choice.historyNumber) &&
    JSON.stringify([...new Set(choice.candidateHistoryNumbers)].sort()) ===
      JSON.stringify(candidates)
  ) {
    return { kind: "selected", historyNumber: choice.historyNumber }
  }
  const [fallback] = latestStartFirst(latest, periods)
  return fallback === undefined
    ? { kind: "choice_required", historyNumbers: latest }
    : { kind: "selected", historyNumber: fallback }
}

/** Candidates ordered by latest slaughter start, then by number, for a deterministic pick. */
export function latestStartFirst(
  histories: readonly string[],
  periods: ReadonlyMap<string, VerifiedPeriod>,
): readonly string[] {
  const start = (history: string) => periods.get(history)?.startDate.toString() ?? ""
  return [...histories].sort((left, right) =>
    start(left) === start(right)
      ? left.localeCompare(right)
      : start(right).localeCompare(start(left)),
  )
}
