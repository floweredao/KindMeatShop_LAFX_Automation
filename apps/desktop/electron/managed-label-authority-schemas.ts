import { z } from "zod"
import {
  AdoptionInputSchema,
  adoptionSettledStatuses,
  ObservationInputSchema,
  WorkspaceInputSchema,
} from "./provenance-ledger-contracts.ts"

export const ManagedHistorySchema = z.strictObject({
  historyNumber: z.string().nullable(),
  productMappingKey: z.string().nullable(),
  structuralFingerprint: z.string().nullable(),
})
const AdoptionSnapshotSchema = AdoptionInputSchema.extend({
  adoptedAt: z.iso.datetime(),
  status: z.enum(["active", "superseded", ...adoptionSettledStatuses]),
  supersededById: z.string().nullable(),
  supersedesId: z.string().nullable(),
})
export const ManagedAuthoritySnapshotSchema = z.strictObject({
  workspaceId: z.string().min(1),
  labels: z.array(
    z.strictObject({
      relativePath: ObservationInputSchema.shape.relativePath,
      labelKey: z.string().min(1),
      observations: z.array(ObservationInputSchema),
      latestPublished: ManagedHistorySchema.nullable(),
      adoptions: z.array(AdoptionSnapshotSchema),
    }),
  ),
})
export type ManagedAuthoritySnapshot = z.infer<typeof ManagedAuthoritySnapshotSchema>

export const RestoreSchema = z.strictObject({
  runId: z.string().min(1),
  snapshot: ManagedAuthoritySnapshotSchema,
  relativePaths: z.array(ObservationInputSchema.shape.relativePath).min(1),
})
export const EnrollmentSchema = z.strictObject({
  runId: z.string().min(1),
  workspace: WorkspaceInputSchema,
  activeRoot: z.string().min(1),
})
export const ActiveRootRebindSchema = z.strictObject({
  workspaceId: z.string().min(1),
  expected: WorkspaceInputSchema.pick({ currentRoot: true, currentRootIdentity: true }),
  replacement: WorkspaceInputSchema.pick({ currentRoot: true, currentRootIdentity: true }),
})
export const ManagedOperationSchema = z.strictObject({
  operationId: z.uuid(),
  workspaceId: z.string().min(1),
  receipt: z.strictObject({
    operationId: z.string().min(1),
    operationPath: z.string().min(1),
    manifestSha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  metadata: z.string().min(1),
  createdAt: z.iso.datetime(),
  resolved: z.boolean().default(false),
  retired: z.boolean().default(false),
})
export type ManagedOperation = z.infer<typeof ManagedOperationSchema>
