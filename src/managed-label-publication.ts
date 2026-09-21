import { mkdir } from "node:fs/promises"
import { join, resolve } from "node:path"
import { z } from "zod"
import { maximumLabelFileBytes, maximumLabelFiles } from "./label-inventory.ts"
import {
  type ManagedManifest,
  managedDirectory,
  managedHash,
  managedHashSchema,
  managedImagePath,
  managedJournalMaximumBytes,
  managedManifestSchema,
  managedOperationIdSchema,
  managedReadImage,
  managedRelativePathSchema,
  requireManaged,
  syncManagedDirectory,
  validateManagedManifest,
  verifyManagedDirectory,
  verifyManagedMembership,
  writeManagedExclusive,
} from "./managed-label-journal.ts"
import {
  type ManagedLabelPublicationResult,
  type ManagedLabelTransaction,
  type PrepareManagedLabelPublicationInput,
  publicationBoundary,
} from "./managed-label-publication-contracts.ts"
import { verifyImages } from "./managed-label-publication-images.ts"
import { executeManagedPublication } from "./managed-label-publication-recovery.ts"
import { verifyRestoreParents } from "./managed-label-restore-paths.ts"
import { pathsOverlap } from "./patched-label-path-safety.ts"

export type {
  ManagedLabelObserver,
  ManagedLabelPublicationResult,
  ManagedLabelReceipt,
  ManagedLabelStep,
  ManagedLabelTransaction,
  PrepareManagedLabelPublicationInput,
  RecoverManagedLabelPublicationInput,
} from "./managed-label-publication-contracts.ts"
export { recoverManagedLabelPublication } from "./managed-label-publication-recovery.ts"

export async function prepareManagedLabelPublication(
  input: PrepareManagedLabelPublicationInput,
): Promise<ManagedLabelPublicationResult<ManagedLabelTransaction>> {
  let operationPath = input.operationDirectory
  return publicationBoundary(
    () => operationPath,
    async () => {
      const operationId = managedOperationIdSchema.parse(input.operationId)
      const activeRoot = await managedDirectory(input.activeRoot)
      const operationDirectory = await managedDirectory(input.operationDirectory)
      requireManaged(
        !pathsOverlap(activeRoot.path, operationDirectory.path),
        "operation directory overlaps active root",
      )
      operationPath = join(operationDirectory.path, operationId)
      const labels = expectedLabelsSchema.parse(input.expectedLabels)
      const replacements = replacementsSchema.parse(input.replacements).map((entry) => ({
        relativePath: entry.relativePath,
        bytes: Buffer.from(entry.bytes),
      }))
      const additions = replacementsSchema.parse(input.restoreAdditions ?? []).map((entry) => ({
        relativePath: entry.relativePath,
        bytes: Buffer.from(entry.bytes),
      }))
      requireManaged(labels.length + additions.length > 0, "no label evidence or restore additions")
      const selected = new Map<string, Buffer>()
      for (const replacement of [...replacements, ...additions]) {
        requireManaged(
          !selected.has(replacement.relativePath.toLowerCase()),
          "duplicate replacement",
        )
        selected.set(replacement.relativePath.toLowerCase(), replacement.bytes)
      }
      const manifestLabels: ManagedManifest["labels"] = labels.map((label) => {
        requireManaged(
          resolve(label.absolutePath) === join(activeRoot.path, label.relativePath),
          "label absolute path mismatch",
        )
        const replacement = replacements.find((entry) => entry.relativePath === label.relativePath)
        return {
          relativePath: label.relativePath,
          before: { sha256: label.sha256, size: label.size },
          after:
            replacement === undefined
              ? null
              : { sha256: managedHash(replacement.bytes), size: replacement.bytes.length },
        }
      })
      requireManaged(
        manifestLabels.filter((label) => label.after !== null).length === replacements.length,
        "replacement is not a member",
      )
      for (const addition of additions) {
        requireManaged(
          !labels.some(
            (label) => label.relativePath.toLowerCase() === addition.relativePath.toLowerCase(),
          ),
          "restore addition is already a member",
        )
        manifestLabels.push({
          relativePath: addition.relativePath,
          before: null,
          after: { sha256: managedHash(addition.bytes), size: addition.bytes.length },
        })
      }
      // Validate all input and the complete live membership before creating any evidence.
      const provisional = managedManifestSchema.parse({
        version: 1,
        purpose: additions.length === 0 ? "validation" : "restore",
        operationId,
        activeRoot,
        operationRoot: operationDirectory,
        labels: manifestLabels,
      })
      validateManagedManifest(provisional)
      await verifyManagedMembership(provisional, "before")
      if (additions.length > 0)
        await verifyRestoreParents(
          activeRoot,
          additions.map((entry) => entry.relativePath),
        )
      await mkdir(operationPath, { mode: 0o700 })
      await syncManagedDirectory(operationDirectory.path)
      const manifest: ManagedManifest = {
        ...provisional,
        operationRoot: await managedDirectory(operationPath),
      }
      for (const [index, label] of manifest.labels.entries()) {
        if (label.after === null) continue
        if (label.before !== null) {
          const beforePath = managedImagePath(operationPath, index, "before")
          await input.beforeStep?.({ step: "persist-preimage", path: beforePath })
          await verifyManagedDirectory(manifest.activeRoot)
          await verifyManagedDirectory(manifest.operationRoot)
          const before = await managedReadImage(
            join(activeRoot.path, label.relativePath),
            label.before,
          )
          await writeManagedExclusive(beforePath, before)
        }
        const afterPath = managedImagePath(operationPath, index, "after")
        await input.beforeStep?.({ step: "persist-postimage", path: afterPath })
        await verifyManagedDirectory(manifest.operationRoot)
        const after = selected.get(label.relativePath.toLowerCase())
        requireManaged(after !== undefined, "replacement missing")
        await writeManagedExclusive(afterPath, after)
      }
      const manifestPath = join(operationPath, "manifest.json")
      await input.beforeStep?.({ step: "seal-manifest", path: manifestPath })
      await verifyManagedMembership(manifest, "before")
      await verifyManagedDirectory(manifest.operationRoot)
      await verifyImages(manifest)
      const bytes = Buffer.from(JSON.stringify(manifest))
      requireManaged(bytes.length <= managedJournalMaximumBytes, "manifest exceeds byte limit")
      await writeManagedExclusive(manifestPath, bytes)
      const receipt = Object.freeze({
        operationId,
        operationPath,
        manifestSha256: managedHash(bytes),
      })
      const recovery = {
        activeRoot: activeRoot.path,
        operationDirectory: operationDirectory.path,
        receipt,
        ...(input.beforeStep ? { beforeStep: input.beforeStep } : {}),
      }
      let busy = false
      const run = (action: "apply" | "pending" | "committed") =>
        publicationBoundary(
          () => operationPath,
          async () => {
            requireManaged(!busy, "transaction call already running")
            busy = true
            try {
              await executeManagedPublication({ ...recovery, decision: action })
            } finally {
              busy = false
            }
          },
        )
      return Object.freeze({
        receipt,
        apply: () => run("apply"),
        rollback: () => run("pending"),
        markCommitted: () => run("committed"),
      })
    },
  )
}

const expectedLabelsSchema = z
  .array(
    z.object({
      absolutePath: z.string().min(1),
      relativePath: managedRelativePathSchema,
      sha256: managedHashSchema,
      size: z.number().int().min(0).max(maximumLabelFileBytes),
    }),
  )
  .max(maximumLabelFiles)

const replacementsSchema = z
  .array(
    z
      .object({
        relativePath: managedRelativePathSchema,
        bytes: z
          .instanceof(Uint8Array)
          .refine((value) => value.byteLength <= maximumLabelFileBytes),
      })
      .strict(),
  )
  .max(maximumLabelFiles)
