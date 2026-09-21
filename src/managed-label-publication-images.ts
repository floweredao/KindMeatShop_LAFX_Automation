import { dirname, join } from "node:path"
import {
  type ManagedManifest,
  managedDirectory,
  managedExists,
  managedImagePath,
  managedReadImage,
  managedTempPath,
  requireManaged,
} from "./managed-label-journal.ts"

export async function verifyImages(manifest: ManagedManifest): Promise<void> {
  for (const [index, label] of manifest.labels.entries()) {
    if (label.after === null) continue
    if (label.before !== null)
      await managedReadImage(
        managedImagePath(manifest.operationRoot.path, index, "before"),
        label.before,
      )
    await managedReadImage(
      managedImagePath(manifest.operationRoot.path, index, "after"),
      label.after,
    )
  }
}

export async function verifyTemps(
  manifest: ManagedManifest,
  events: ReadonlySet<string>,
): Promise<void> {
  for (const [index, label] of manifest.labels.entries()) {
    if (label.after === null) continue
    const parent = dirname(join(manifest.activeRoot.path, label.relativePath))
    if (label.before !== null || (await managedExists(parent))) await managedDirectory(parent)
    for (const direction of ["before", "after"] as const) {
      const path = managedTempPath(manifest, index, direction)
      if (await managedExists(path)) {
        requireManaged(
          events.has(`${direction === "before" ? "rollback" : "apply"}-${index}`),
          `unowned replacement temp: ${path}`,
        )
        const image = direction === "before" ? label.before : label.after
        requireManaged(image !== null, "unexpected absent-preimage temporary file")
        await managedReadImage(path, image)
      }
    }
  }
}
