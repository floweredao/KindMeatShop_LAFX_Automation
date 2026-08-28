import type { InventoryRow } from "./inventory-table.ts"
import type { LabelFile } from "./label-inventory.ts"
import type { LabelSpecies } from "./label-species.ts"

export type InventoryProductIdentity = {
  readonly category: string
  readonly origin: string
  readonly productName: string
}

export type ProductMappingBinding = {
  readonly label: {
    readonly partName: string
    readonly species: Exclude<LabelSpecies, "conflict">
  }
  readonly target: InventoryProductIdentity
}

export type MappingRequired = {
  readonly candidates: readonly InventoryProductIdentity[]
  readonly partName: string
  readonly relativePath: string
  readonly species: Exclude<LabelSpecies, "conflict">
}

export type InventoryCandidateSelection =
  | { readonly inventory: InventoryRow; readonly kind: "selected" }
  | { readonly kind: "duplicate"; readonly sourceRows: readonly number[] }
  | { readonly kind: "mapping_required"; readonly mapping: MappingRequired }

function normalized(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/gu, "").toLocaleLowerCase("ko-KR")
}

export function productMappingLabelKey(binding: ProductMappingBinding["label"]): string {
  return `${binding.species}\u0000${normalized(binding.partName)}`
}

export function inventoryProductIdentityKey(identity: InventoryProductIdentity): string {
  return [identity.category, identity.productName, identity.origin].map(normalized).join("\u0000")
}

export function productIdentityMatches(
  first: InventoryProductIdentity,
  second: InventoryProductIdentity,
): boolean {
  return inventoryProductIdentityKey(first) === inventoryProductIdentityKey(second)
}

export function selectInventoryCandidate(
  label: LabelFile,
  species: LabelSpecies,
  candidates: readonly InventoryRow[],
  bindings: readonly ProductMappingBinding[],
): InventoryCandidateSelection {
  const groups = new Map<string, readonly InventoryRow[]>()
  for (const inventory of candidates) {
    const key = inventoryProductIdentityKey(inventory)
    groups.set(key, [...(groups.get(key) ?? []), inventory])
  }
  const duplicate = [...groups.values()].find((group) => group.length > 1)
  if (duplicate !== undefined) {
    return { kind: "duplicate", sourceRows: duplicate.map((item) => item.sourceRow) }
  }
  const labelKey = productMappingLabelKey({
    partName: label.partName,
    species: species === "conflict" ? "unknown" : species,
  })
  const binding = bindings.find((item) => productMappingLabelKey(item.label) === labelKey)
  if (binding === undefined && groups.size === 1) {
    const onlyCandidate = [...groups.values()][0]?.[0]
    if (onlyCandidate !== undefined) return { inventory: onlyCandidate, kind: "selected" }
  }
  const selected =
    binding === undefined
      ? undefined
      : [...groups.values()].find(
          (group) =>
            group.length === 1 &&
            productIdentityMatches(binding.target, group[0] ?? binding.target),
        )?.[0]
  if (selected !== undefined) {
    return { inventory: selected, kind: "selected" }
  }
  return {
    kind: "mapping_required",
    mapping: {
      candidates: [...groups.values()].map((group) => ({
        category: group[0]?.category ?? "",
        origin: group[0]?.origin ?? "",
        productName: group[0]?.productName ?? "",
      })),
      partName: label.partName,
      relativePath: label.relativePath,
      species: species === "conflict" ? "unknown" : species,
    },
  }
}
