import { scanLabelFolder } from "../../../src/label-inventory.ts"
import { labelSpecies } from "../../../src/label-species.ts"
import {
  inventoryProductIdentityKey,
  type ProductMappingBinding,
  selectInventoryCandidate,
} from "../../../src/product-mapping.ts"
import { readInventoryWorkbook } from "../../../src/xlsx-reader.ts"
import type { DesktopLedgerLabelMap, DesktopProductIdentity, DesktopSettings } from "./contracts.ts"

/** Read-only view of the same label → 관리대장 matching that validation uses. */
export async function readLedgerLabelMap(
  settings: DesktopSettings,
  workspaceId: string,
  bindings: readonly ProductMappingBinding[],
): Promise<DesktopLedgerLabelMap> {
  if (settings.inventoryWorkbook.trim() === "")
    return {
      kind: "unavailable",
      message: "설정에서 관리대장(XLSX)을 고르면 연결을 볼 수 있어요.",
    }
  const [scan, inventory] = await Promise.all([
    scanLabelFolder(settings.labelFolder),
    readInventoryWorkbook(settings.inventoryWorkbook),
  ])
  if (!scan.ok)
    return { kind: "unavailable", message: "라벨 폴더를 읽지 못했어요. 설정을 확인해 주세요." }
  if (!inventory.ok)
    return { kind: "unavailable", message: "관리대장을 읽지 못했어요. 파일을 확인해 주세요." }

  const products = new Map<string, { identity: DesktopProductIdentity; relativePaths: string[] }>()
  for (const row of inventory.rows) {
    const key = inventoryProductIdentityKey(row)
    if (!products.has(key))
      products.set(key, {
        identity: { category: row.category, origin: row.origin, productName: row.productName },
        relativePaths: [],
      })
  }
  const unlinkedLabels: { relativePath: string; reason: "multiple_products" | "no_product" }[] = []
  for (const label of scan.labels) {
    const species = labelSpecies(label)
    if (species === "conflict") {
      unlinkedLabels.push({ relativePath: label.relativePath, reason: "no_product" })
      continue
    }
    const selection = selectInventoryCandidate(
      label,
      species,
      inventory.rows,
      bindings,
      workspaceId,
    )
    if (selection.kind !== "selected") {
      unlinkedLabels.push({
        relativePath: label.relativePath,
        reason: selection.kind === "mapping_required" ? "multiple_products" : "no_product",
      })
      continue
    }
    const keys = new Set(selection.inventories.map(inventoryProductIdentityKey))
    for (const key of keys) products.get(key)?.relativePaths.push(label.relativePath)
  }
  return { kind: "ready", products: [...products.values()], unlinkedLabels }
}
