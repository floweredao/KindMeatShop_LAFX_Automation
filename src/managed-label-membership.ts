import { lstat, readdir } from "node:fs/promises"
import { join } from "node:path"
import {
  maximumLabelFileBytes,
  maximumLabelFiles,
  maximumLabelFolderBytes,
  maximumLabelFolderDepth,
  maximumLabelFolderEntries,
} from "./label-inventory.ts"
import {
  managedDirectory,
  managedHash,
  managedRead,
  requireManaged,
  verifyManagedDirectory,
} from "./managed-label-file-io.ts"
import {
  type ManagedDirectoryIdentity,
  type ManagedImage,
  type ManagedManifest,
  managedRelativePathSchema,
} from "./managed-label-manifest.ts"

/** Scan every directory entry, including non-labels, so symlinks cannot hide in a skipped branch. */
export async function scanManagedMembership(
  root: ManagedDirectoryIdentity,
  additionalEntries?: ReadonlySet<string>,
): Promise<Map<string, ManagedImage>> {
  await verifyManagedDirectory(root)
  const labels = new Map<string, ManagedImage>()
  const pending = [{ path: root.path, relativePath: "", depth: 0 }]
  const missingEntries = new Set(additionalEntries)
  let entries = 0
  let totalBytes = 0
  while (pending.length > 0) {
    const directory = pending.pop()
    if (directory === undefined) break
    await managedDirectory(directory.path)
    for (const entry of await readdir(directory.path, { withFileTypes: true })) {
      entries += 1
      requireManaged(
        entries <= maximumLabelFolderEntries + maximumLabelFiles * 2,
        "too many entries",
      )
      const path = join(directory.path, entry.name)
      const relativePath =
        directory.relativePath === "" ? entry.name : `${directory.relativePath}/${entry.name}`
      missingEntries.delete(relativePath)
      const metadata = await lstat(path)
      requireManaged(!metadata.isSymbolicLink(), `symbolic link: ${path}`)
      if (metadata.isDirectory()) {
        requireManaged(directory.depth < maximumLabelFolderDepth, "folder too deep")
        pending.push({ path, relativePath, depth: directory.depth + 1 })
      } else {
        requireManaged(metadata.isFile(), `unsupported entry: ${path}`)
        if (!entry.name.toLowerCase().endsWith(".lafx")) continue
        managedRelativePathSchema.parse(relativePath)
        const bytes = await managedRead(path, maximumLabelFileBytes)
        totalBytes += bytes.length
        requireManaged(totalBytes <= maximumLabelFolderBytes, "label folder exceeds byte limit")
        requireManaged(labels.size < maximumLabelFiles, "too many labels")
        labels.set(relativePath, { sha256: managedHash(bytes), size: bytes.length })
      }
    }
  }
  if (additionalEntries !== undefined)
    requireManaged(
      entries + missingEntries.size <= maximumLabelFolderEntries,
      "restored tree exceeds entry limit",
    )
  await verifyManagedDirectory(root)
  return labels
}

export async function verifyManagedMembership(
  manifest: ManagedManifest,
  state: "before" | "after" | "mixed",
): Promise<Map<string, ManagedImage>> {
  const actual = await scanManagedMembership(manifest.activeRoot)
  const knownPaths = new Set(manifest.labels.map((label) => label.relativePath))
  requireManaged(
    [...actual.keys()].every((path) => knownPaths.has(path)),
    "label membership changed",
  )
  for (const label of manifest.labels) {
    const current = actual.get(label.relativePath)
    const before =
      state !== "after" &&
      (label.before === null
        ? current === undefined
        : current?.sha256 === label.before.sha256 && current.size === label.before.size)
    const afterImage = label.after ?? label.before
    const after =
      state !== "before" &&
      afterImage !== null &&
      current?.sha256 === afterImage.sha256 &&
      current.size === afterImage.size
    requireManaged(before || after, `missing or third-state label: ${label.relativePath}`)
  }
  return actual
}
