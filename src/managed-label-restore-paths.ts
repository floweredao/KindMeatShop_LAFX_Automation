import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { maximumLabelFolderDepth } from "./label-inventory.ts"
import {
  managedDirectory,
  managedExists,
  requireManaged,
  syncManagedDirectory,
  verifyManagedDirectory,
} from "./managed-label-file-io.ts"
import type { ManagedDirectoryIdentity } from "./managed-label-manifest.ts"
import { scanManagedMembership } from "./managed-label-membership.ts"
import type { ManagedLabelObserver } from "./managed-label-publication-contracts.ts"

function parentPaths(relativePath: string): readonly string[] {
  const parts = relativePath.split("/")
  requireManaged(parts.length - 1 <= maximumLabelFolderDepth, "restore path is too deep")
  return parts.slice(0, -1).map((_part, index) => parts.slice(0, index + 1).join("/"))
}

/** Reject conflicting parents and an oversized restored tree before sealing an operation. */
export async function verifyRestoreParents(
  root: ManagedDirectoryIdentity,
  relativePaths: readonly string[],
): Promise<void> {
  const projectedEntries = new Set(relativePaths)
  for (const relativePath of relativePaths) {
    for (const parent of parentPaths(relativePath)) {
      projectedEntries.add(parent)
      const absolute = join(root.path, parent)
      if (await managedExists(absolute)) await managedDirectory(absolute)
    }
  }
  await scanManagedMembership(root, projectedEntries)
}

/** The sealed restore intent precedes creation. Rollback never deletes these directories. */
export async function createRestoreParents(
  root: ManagedDirectoryIdentity,
  relativePath: string,
  beforeStep?: ManagedLabelObserver,
): Promise<void> {
  for (const parent of parentPaths(relativePath)) {
    const absolute = join(root.path, parent)
    await verifyManagedDirectory(root)
    if (!(await managedExists(absolute))) {
      await beforeStep?.({ step: "create-restore-directory", path: absolute })
      await verifyManagedDirectory(root)
      await managedDirectory(dirname(absolute))
      try {
        await mkdir(absolute, { mode: 0o700 })
      } catch (error) {
        if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error
      }
      await syncManagedDirectory(dirname(absolute))
    }
    await managedDirectory(absolute)
  }
}
