import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { z } from "zod"
import { maximumLabelFiles } from "./label-inventory.ts"
import { managedRead, requireManaged, verifyManagedDirectory } from "./managed-label-file-io.ts"
import { type ManagedManifest, managedHashSchema } from "./managed-label-manifest.ts"

export {
  ManagedPublicationBlocked,
  managedDirectory,
  managedExists,
  managedHash,
  managedImagePath,
  managedRead,
  managedReadImage,
  managedTempPath,
  requireManaged,
  syncManagedDirectory,
  verifyManagedDirectory,
  writeManagedExclusive,
} from "./managed-label-file-io.ts"
export {
  type ManagedDirectoryIdentity,
  type ManagedImage,
  type ManagedManifest,
  type ManagedManifestLabel,
  managedHashSchema,
  managedJournalMaximumBytes,
  managedManifestSchema,
  managedOperationIdSchema,
  managedRelativePathSchema,
  validateManagedManifest,
} from "./managed-label-manifest.ts"
export { scanManagedMembership, verifyManagedMembership } from "./managed-label-membership.ts"

const journalSchema = z
  .object({
    version: z.literal(1),
    manifestSha256: managedHashSchema,
    event: z.string().max(64),
  })
  .strict()

export function managedJournalEvents(manifest: ManagedManifest): ReadonlySet<string> {
  return new Set([
    "apply-started",
    "applied",
    "rollback-started",
    "rolled-back",
    "committed",
    "temp-conflict",
    ...manifest.labels.flatMap((label, index) =>
      label.after === null ? [] : [`apply-${index}`, `rollback-${index}`],
    ),
  ])
}

export async function readManagedJournal(
  manifest: ManagedManifest,
  manifestSha256: string,
): Promise<ReadonlySet<string>> {
  const operationPath = manifest.operationRoot.path
  await verifyManagedDirectory(manifest.operationRoot)
  const allowedEvents = managedJournalEvents(manifest)
  const imageNames = new Set(
    manifest.labels.flatMap((label, index) =>
      label.after === null
        ? []
        : [...(label.before === null ? [] : [`${index}.before.bin`]), `${index}.after.bin`],
    ),
  )
  const events = new Set<string>()
  const entries = await readdir(operationPath)
  requireManaged(entries.length <= maximumLabelFiles * 4 + 7, "operation entry limit exceeded")
  for (const name of entries) {
    if (name === "manifest.json" || imageNames.has(name)) continue
    const event = name.endsWith(".json") ? name.slice(0, -5) : ""
    requireManaged(allowedEvents.has(event), `unknown operation artifact: ${name}`)
    const bytes = await managedRead(join(operationPath, name), 4096)
    const record = journalSchema.parse(JSON.parse(bytes.toString("utf8")))
    requireManaged(
      record.event === event && record.manifestSha256 === manifestSha256,
      "journal mismatch",
    )
    events.add(event)
  }
  return events
}

export function managedJournalBytes(event: string, manifestSha256: string): Buffer {
  return Buffer.from(JSON.stringify({ version: 1, manifestSha256, event }))
}
