import { z } from "zod"
import type { DesktopLabelRestoreRequest } from "./contracts.ts"
import { parseRelativeLabelPath } from "./ipc-contract.ts"

const RestoreRequestSchema = z.strictObject({
  backupId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/u),
  expectedAuthorityRevision: z.string().min(1).max(512),
  scope: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("folder") }),
    z.strictObject({
      kind: z.literal("label"),
      relativePath: z
        .string()
        .max(1024)
        .refine((value) => parseRelativeLabelPath(value) === value),
    }),
  ]),
})

export function parseDesktopLabelRestoreRequest(value: unknown): DesktopLabelRestoreRequest | null {
  const parsed = RestoreRequestSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
