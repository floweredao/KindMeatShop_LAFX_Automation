import { scanLabelFolder } from "../../../src/label-inventory.ts"
import { labelSpecies } from "../../../src/label-species.ts"
import { normalizedProductName } from "../../../src/normalized-product-name.ts"
import {
  inventoryProductIdentityKey,
  selectInventoryCandidate,
} from "../../../src/product-mapping.ts"
import { readInventoryWorkbook } from "../../../src/xlsx-reader.ts"
import type { DesktopProductLinkPrompt, DesktopSettings } from "./contracts.ts"

/** Read-only candidate browsing uses the same compatibility check as execution. */
export async function readProductLinkCandidates(
  settings: DesktopSettings,
  relativePath: string,
  workspaceId: string,
): Promise<DesktopProductLinkPrompt> {
  const [scan, inventory] = await Promise.all([
    scanLabelFolder(settings.labelFolder),
    readInventoryWorkbook(settings.inventoryWorkbook),
  ])
  if (!scan.ok || !inventory.ok) throw new Error("Cannot read labels or inventory")
  const label = scan.labels.find((item) => item.relativePath === relativePath)
  if (label === undefined) throw new Error("Label is no longer in this workspace")
  const species = labelSpecies(label)
  if (species === "conflict") throw new Error("Label species conflict")
  const identities = new Map(
    inventory.rows.map((row) => [
      inventoryProductIdentityKey(row),
      { category: row.category, productName: row.productName, origin: row.origin },
    ]),
  )
  const candidateDetails = [...identities.values()].flatMap((identity) => {
    const selection = selectInventoryCandidate(
      label,
      species,
      inventory.rows,
      [
        {
          mode: "explicit_product_link",
          workspaceId,
          label: { relativePath, partName: label.partName, species },
          target: identity,
        },
      ],
      workspaceId,
    )
    return selection.kind !== "selected"
      ? []
      : [
          {
            identity,
            historyNumbers: selection.inventories.flatMap((row) =>
              row.historyNumber === null ? [] : [String(row.historyNumber)],
            ),
            sourceRows: selection.inventories.map((row) => row.sourceRow),
          },
        ]
  })
  return {
    relativePath,
    partName: label.partName,
    normalizedName: normalizedProductName(label.partName),
    species,
    candidates: candidateDetails.map((detail) => detail.identity),
    candidateDetails,
  }
}
