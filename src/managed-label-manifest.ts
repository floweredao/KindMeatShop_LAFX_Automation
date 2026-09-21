import { z } from "zod"
import {
  maximumLabelFileBytes,
  maximumLabelFiles,
  maximumLabelFolderBytes,
} from "./label-inventory.ts"
import { requireManaged } from "./managed-label-file-io.ts"

export const managedJournalMaximumBytes = 1024 * 1024
export const managedHashSchema = z.string().regex(/^[a-f0-9]{64}$/u)
export const managedOperationIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u)
export const managedRelativePathSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine(
    (value) =>
      value
        .split("/")
        .every(
          (part) =>
            part.length > 0 &&
            part !== "." &&
            part !== ".." &&
            [...part].every((character) => character.charCodeAt(0) >= 32) &&
            !/[\\:<>"|?*]/u.test(part) &&
            !/[. ]$/u.test(part) &&
            !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part),
        ) && value.toLowerCase().endsWith(".lafx"),
  )

const identitySchema = z
  .object({
    path: z.string().min(1).max(4096),
    dev: z.string().regex(/^\d+$/u),
    ino: z.string().regex(/^\d+$/u),
  })
  .strict()

const imageSchema = z
  .object({
    sha256: managedHashSchema,
    size: z.number().int().min(0).max(maximumLabelFileBytes),
  })
  .strict()

export const managedManifestSchema = z
  .object({
    version: z.literal(1),
    purpose: z.enum(["validation", "restore"]).default("validation"),
    operationId: managedOperationIdSchema,
    activeRoot: identitySchema,
    operationRoot: identitySchema,
    labels: z
      .array(
        z
          .object({
            relativePath: managedRelativePathSchema,
            before: imageSchema.nullable(),
            after: imageSchema.nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(maximumLabelFiles),
  })
  .strict()

export type ManagedManifest = z.infer<typeof managedManifestSchema>
export type ManagedManifestLabel = ManagedManifest["labels"][number]
export type ManagedDirectoryIdentity = z.infer<typeof identitySchema>
export type ManagedImage = z.infer<typeof imageSchema>

export function validateManagedManifest(manifest: ManagedManifest): void {
  const names = new Set<string>()
  let beforeBytes = 0
  let afterBytes = 0
  for (const label of manifest.labels) {
    const name = label.relativePath.toLowerCase()
    requireManaged(!names.has(name), `duplicate label: ${label.relativePath}`)
    names.add(name)
    requireManaged(
      label.before !== null || (manifest.purpose === "restore" && label.after !== null),
      "absent preimage is only valid for explicit restore additions",
    )
    beforeBytes += label.before?.size ?? 0
    afterBytes += (label.after ?? label.before)?.size ?? 0
  }
  requireManaged(
    beforeBytes <= maximumLabelFolderBytes && afterBytes <= maximumLabelFolderBytes,
    "label folder exceeds byte limit",
  )
}
