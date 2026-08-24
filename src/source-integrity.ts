import { createHash } from "node:crypto"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import { type LabelFile, scanLabelFolder } from "./label-inventory.ts"
import { maximumWorkbookBytes } from "./xlsx-reader.ts"

export type SourceSnapshot = {
  readonly inventoryWorkbook?: {
    readonly path: string
    readonly sha256: string
  }
  readonly labels: readonly LabelFile[]
}

export type SourceSnapshotVerification =
  | { readonly ok: true }
  | { readonly ok: false; readonly source: "inventory_workbook" | "labels" }

export async function readFileSha256(path: string): Promise<string | null> {
  const source = await readRegularFileWithinLimit(path, maximumWorkbookBytes)
  return source.ok ? createHash("sha256").update(source.bytes).digest("hex") : null
}

export function labelInventoriesMatch(
  initial: readonly LabelFile[],
  current: readonly LabelFile[],
): boolean {
  return (
    initial.length === current.length &&
    initial.every((label, index) => {
      const currentLabel = current[index]
      return (
        currentLabel !== undefined &&
        label.relativePath === currentLabel.relativePath &&
        label.size === currentLabel.size &&
        label.sha256 === currentLabel.sha256
      )
    })
  )
}

export async function verifySourceSnapshot(
  sourceRootPath: string,
  snapshot: SourceSnapshot,
): Promise<SourceSnapshotVerification> {
  if (
    snapshot.inventoryWorkbook !== undefined &&
    (await readFileSha256(snapshot.inventoryWorkbook.path)) !== snapshot.inventoryWorkbook.sha256
  ) {
    return { ok: false, source: "inventory_workbook" }
  }
  const currentLabels = await scanLabelFolder(sourceRootPath)
  if (!currentLabels.ok || !labelInventoriesMatch(snapshot.labels, currentLabels.labels)) {
    return { ok: false, source: "labels" }
  }
  return { ok: true }
}
