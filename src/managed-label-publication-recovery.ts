import { chmod, link, lstat, rename, unlink } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { z } from "zod"
import {
  managedDirectory,
  managedExists,
  managedHash,
  managedHashSchema,
  managedImagePath,
  managedJournalBytes,
  managedJournalMaximumBytes,
  managedManifestSchema,
  managedOperationIdSchema,
  managedRead,
  managedReadImage,
  managedTempPath,
  readManagedJournal,
  requireManaged,
  syncManagedDirectory,
  validateManagedManifest,
  verifyManagedDirectory,
  verifyManagedMembership,
  writeManagedExclusive,
} from "./managed-label-journal.ts"
import {
  type ManagedLabelPublicationResult,
  publicationBoundary,
  type RecoverManagedLabelPublicationInput,
} from "./managed-label-publication-contracts.ts"
import { verifyImages, verifyTemps } from "./managed-label-publication-images.ts"
import { createRestoreParents } from "./managed-label-restore-paths.ts"
import { pathsOverlap } from "./patched-label-path-safety.ts"

export async function recoverManagedLabelPublication(
  input: RecoverManagedLabelPublicationInput,
): Promise<ManagedLabelPublicationResult<void>> {
  return publicationBoundary(
    () => input.receipt.operationPath,
    () => executeManagedPublication(input),
  )
}

const receiptSchema = z
  .object({
    operationId: managedOperationIdSchema,
    operationPath: z.string().min(1).max(4096),
    manifestSha256: managedHashSchema,
  })
  .strict()

export async function executeManagedPublication(
  input: Omit<RecoverManagedLabelPublicationInput, "decision"> & {
    readonly decision: "apply" | "pending" | "committed"
  },
): Promise<void> {
  const receipt = receiptSchema.parse(input.receipt)
  z.enum(["apply", "pending", "committed"]).parse(input.decision)
  const activeRoot = await managedDirectory(input.activeRoot)
  const operationDirectory = await managedDirectory(input.operationDirectory)
  const operationPath = join(operationDirectory.path, receipt.operationId)
  requireManaged(
    resolve(receipt.operationPath) === operationPath,
    "receipt operation path mismatch",
  )
  requireManaged(
    !pathsOverlap(activeRoot.path, operationDirectory.path),
    "operation directory overlaps active root",
  )
  await managedDirectory(operationPath)
  const bytes = await managedRead(join(operationPath, "manifest.json"), managedJournalMaximumBytes)
  requireManaged(managedHash(bytes) === receipt.manifestSha256, "manifest hash mismatch")
  const manifest = managedManifestSchema.parse(JSON.parse(bytes.toString("utf8")))
  validateManagedManifest(manifest)
  requireManaged(
    manifest.operationId === receipt.operationId &&
      manifest.activeRoot.path === activeRoot.path &&
      manifest.operationRoot.path === operationPath,
    "manifest root or operation mismatch",
  )
  await verifyManagedDirectory(manifest.activeRoot)
  const events = await readManagedJournal(manifest, receipt.manifestSha256)
  requireManaged(!events.has("temp-conflict"), "temporary path ownership conflict")
  await verifyImages(manifest)
  await verifyTemps(manifest, events)

  const journal = async (event: string) => {
    const path = join(operationPath, `${event}.json`)
    const current = await readManagedJournal(manifest, receipt.manifestSha256)
    if (current.has(event)) return
    await input.beforeStep?.({ step: "journal", path })
    await verifyManagedDirectory(manifest.operationRoot)
    await writeManagedExclusive(path, managedJournalBytes(event, receipt.manifestSha256))
  }

  const cleanTemps = async (state: "before" | "after") => {
    for (const [index, label] of manifest.labels.entries()) {
      if (label.after === null) continue
      for (const direction of ["before", "after"] as const) {
        const path = managedTempPath(manifest, index, direction)
        if (!(await managedExists(path))) continue
        await input.beforeStep?.({ step: "cleanup-temp", path })
        await verifyManagedMembership(manifest, state)
        const image = direction === "before" ? label.before : label.after
        requireManaged(image !== null, "unexpected absent-preimage temporary file")
        await managedReadImage(path, image)
        await unlink(path)
        await syncManagedDirectory(dirname(path))
      }
    }
  }

  const replace = async (index: number, direction: "before" | "after") => {
    const label = manifest.labels[index]
    requireManaged(label !== undefined && label.after !== null, "invalid replacement index")
    const image = direction === "before" ? label.before : label.after
    const path = join(manifest.activeRoot.path, label.relativePath)
    const temporaryPath = managedTempPath(manifest, index, direction)
    const event = `${direction === "before" ? "rollback" : "apply"}-${index}`
    await journal(event)
    if (direction === "after" && label.before === null)
      await createRestoreParents(manifest.activeRoot, label.relativePath, input.beforeStep)
    if (image === null) {
      // An explicit restore addition rolls back to absence, never to an invented preimage.
      await input.beforeStep?.({ step: "replace-live", path })
      await verifyManagedMembership(manifest, "mixed")
      await managedReadImage(path, label.after)
      await unlink(path)
      await syncManagedDirectory(dirname(path))
      return
    }
    await input.beforeStep?.({ step: "stage-replacement", path: temporaryPath })
    await verifyManagedMembership(manifest, "mixed")
    await verifyManagedDirectory(manifest.operationRoot)
    const imageBytes = await managedReadImage(
      managedImagePath(operationPath, index, direction),
      image,
    )
    if (await managedExists(temporaryPath)) {
      // Only a journal entry from an earlier invocation may own an existing temp.
      if (!events.has(event)) {
        await journal("temp-conflict")
        requireManaged(false, `temporary path ownership conflict: ${temporaryPath}`)
      }
      await managedReadImage(temporaryPath, image)
    } else {
      try {
        await writeManagedExclusive(temporaryPath, imageBytes)
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "EEXIST") {
          await journal("temp-conflict")
        }
        throw error
      }
    }
    await input.beforeStep?.({ step: "replace-live", path })
    await verifyManagedMembership(manifest, "mixed")
    await verifyManagedDirectory(manifest.operationRoot)
    // Revalidate both images and the target after the observer, before native replacement.
    if (label.before !== null)
      await managedReadImage(managedImagePath(operationPath, index, "before"), label.before)
    await managedReadImage(managedImagePath(operationPath, index, "after"), label.after)
    await managedReadImage(temporaryPath, image)
    if (direction === "after" && label.before === null) {
      requireManaged(!(await managedExists(path)), "restore addition target appeared")
      // link is create-if-absent, unlike rename which could overwrite a newly appeared file.
      // Both files are on the target volume; a failed link preserves absence and evidence.
      await link(temporaryPath, path)
      await unlink(temporaryPath)
    } else {
      const expected = direction === "before" ? label.after : label.before
      requireManaged(expected !== null, "replacement preimage is absent")
      await managedReadImage(path, expected)
      // The staged image is created owner-only; the replaced label keeps its own permissions.
      await chmod(temporaryPath, (await lstat(path)).mode & 0o7777)
      // No unlink-first fallback: if rename fails, the live file and durable preimage remain.
      await rename(temporaryPath, path)
    }
    await syncManagedDirectory(dirname(path))
    await managedReadImage(path, image)
  }

  switch (input.decision) {
    case "apply": {
      requireManaged(events.size === 0, "operation already started; use recovery")
      await verifyManagedMembership(manifest, "before")
      for (const [index, label] of manifest.labels.entries()) {
        if (label.after === null) continue
        requireManaged(
          !(await managedExists(managedTempPath(manifest, index, "before"))) &&
            !(await managedExists(managedTempPath(manifest, index, "after"))),
          "preexisting replacement temp",
        )
      }
      await journal("apply-started")
      for (const [index, label] of manifest.labels.entries()) {
        if (label.after !== null) await replace(index, "after")
      }
      await input.beforeStep?.({ step: "verify-applied", path: manifest.activeRoot.path })
      await verifyManagedMembership(manifest, "after")
      await journal("applied")
      await verifyManagedMembership(manifest, "after")
      return
    }
    case "pending": {
      requireManaged(!events.has("committed"), "committed operation cannot roll back")
      await verifyManagedMembership(manifest, "mixed")
      await journal("rollback-started")
      for (const [index, label] of manifest.labels.entries()) {
        if (label.after === null) continue
        const current = await verifyManagedMembership(manifest, "mixed")
        if (current.get(label.relativePath)?.sha256 !== label.before?.sha256) {
          await replace(index, "before")
        }
      }
      await verifyManagedMembership(manifest, "before")
      await cleanTemps("before")
      await journal("rolled-back")
      await verifyManagedMembership(manifest, "before")
      return
    }
    case "committed": {
      requireManaged(!events.has("rollback-started"), "rollback already started")
      await input.beforeStep?.({ step: "verify-applied", path: manifest.activeRoot.path })
      await verifyManagedMembership(manifest, "after")
      // SQLite is authoritative even if interruption prevented writing 'applied'.
      await journal("committed")
      await cleanTemps("after")
      await verifyManagedMembership(manifest, "after")
      return
    }
    default: {
      const unreachable: never = input.decision
      return unreachable
    }
  }
}
