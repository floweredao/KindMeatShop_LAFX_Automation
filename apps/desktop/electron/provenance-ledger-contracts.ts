import { z } from "zod"
import type { ManagedAuthoritySnapshot, ManagedOperation } from "./managed-label-authority.ts"
import type { ManagedTemplateVersion } from "./managed-label-template-authority.ts"

export const provenanceSchemaVersion = 5
export const publicationPhaseRanks = {
  prepared: 1,
  published: 2,
  archived: 3,
  rolled_back: 4,
} as const

const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/)
const IdentifierSchema = z.string().trim().min(1).max(200)
const LedgerPathSchema = z.string().trim().min(1).max(4096)
const HistoryNumberSchema = z.string().trim().min(1).max(100)
const FingerprintSchema = z.string().trim().min(1).max(600)
const RootIdentitySchema = z.string().trim().min(1).max(600)
const forbiddenPathCharacters = '<>:"|?*'

function isPortableLabelPath(value: string): boolean {
  if (
    value.includes("\\") ||
    value.startsWith("/") ||
    [...value].some(
      (character) => character.charCodeAt(0) < 32 || forbiddenPathCharacters.includes(character),
    )
  ) {
    return false
  }
  const segments = value.split("/")
  if (segments.some((segment) => segment === "" || segment === "." || segment === ".."))
    return false
  return /\.lafx$/i.test(value)
}

const LabelRelativePathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine(isPortableLabelPath, { message: "Label paths must be portable relative .lafx paths" })

export const observationRoles = [
  "original",
  "field_current",
  "output_planned",
  "output_actual",
] as const
export const adoptionSettledStatuses = [
  "absorbed",
  "revoked",
  "expired",
  "review_required",
  "invalidated",
] as const

export const WorkspaceInputSchema = z.strictObject({
  currentRoot: LedgerPathSchema,
  currentRootIdentity: RootIdentitySchema,
  id: IdentifierSchema,
  originalRoot: LedgerPathSchema,
  originalRootIdentity: RootIdentitySchema,
  outputRoot: LedgerPathSchema,
  outputRootIdentity: RootIdentitySchema.nullable().default(null),
})
export const WorkspaceMigrationCommitSchema = z.strictObject({
  expected: WorkspaceInputSchema,
  replacement: WorkspaceInputSchema,
  resetLabelKeys: z.array(IdentifierSchema).max(10_000).default([]),
  runId: IdentifierSchema,
})
export const PreviousBackupRecoveryBindSchema = z.strictObject({
  candidateRoot: LedgerPathSchema,
  candidateRootIdentity: RootIdentitySchema,
  expectedCurrentRoot: LedgerPathSchema,
  expectedCurrentRootIdentity: RootIdentitySchema,
  expectedOriginalRootIdentity: RootIdentitySchema,
  workspaceId: IdentifierSchema,
})
export const PreviousBackupRecoveryInputSchema = z.strictObject({
  candidateRoot: LedgerPathSchema.nullable(),
  candidateRootIdentity: RootIdentitySchema.nullable(),
  restoredAt: z.iso.datetime(),
  workspaceId: IdentifierSchema,
})
export const RunInputSchema = z.strictObject({
  id: IdentifierSchema,
  parentRunId: IdentifierSchema.nullable().default(null),
  workspaceId: IdentifierSchema,
})
export const ObservationInputSchema = z.strictObject({
  byteLength: z.number().int().nonnegative().safe(),
  contentSha256: Sha256Schema,
  historyNumber: HistoryNumberSchema.nullable().default(null),
  labelKey: IdentifierSchema,
  productMappingKey: FingerprintSchema.nullable().default(null),
  relativePath: LabelRelativePathSchema,
  role: z.enum(observationRoles),
  structuralFingerprint: FingerprintSchema.nullable().default(null),
})
export const ObservationBatchSchema = z.array(ObservationInputSchema).min(1)
export const PublicationEntryInputSchema = z.strictObject({
  detail: z.string().max(4096),
  phase: z.enum(["prepared", "published", "archived", "rolled_back"]),
  runId: IdentifierSchema,
})
export const AdoptionInputSchema = z.strictObject({
  acceptedRunId: IdentifierSchema.nullable(),
  adoptedHistoryNumber: HistoryNumberSchema,
  fieldSha256: Sha256Schema,
  id: IdentifierSchema,
  labelKey: IdentifierSchema,
  policyVersion: z.number().int().positive().safe(),
  productMappingKey: FingerprintSchema,
  provider: z.enum(["meatwatch_import", "mtrace_domestic"]),
  providerVerifiedAt: z.iso.datetime(),
  relativePath: LabelRelativePathSchema,
  resolvedXlsxHistoryNumber: HistoryNumberSchema.nullable(),
  slaughterDate: z.iso.date(),
  slaughterEndDate: z.iso.date().nullable().default(null),
  source: z.enum(["app_recorded", "accepted_external"]),
  structuralFingerprint: FingerprintSchema,
  workspaceId: IdentifierSchema,
})
export const AdoptionSettlementSchema = z.strictObject({
  adoptionId: IdentifierSchema,
  status: z.enum(adoptionSettledStatuses),
})
export const PublishedRunCommitSchema = z.strictObject({
  absorptionAdoptionIds: z.array(IdentifierSchema).max(10_000),
  adoptions: z.array(AdoptionInputSchema).max(10_000).default([]),
  currentRoot: LedgerPathSchema,
  currentRootIdentity: RootIdentitySchema,
  fieldCurrentObservations: z.array(
    ObservationInputSchema.extend({ role: z.literal("field_current") }),
  ),
  outputRootIdentity: RootIdentitySchema,
  runId: IdentifierSchema,
  workspaceId: IdentifierSchema,
})

export type LedgerWorkspace = z.infer<typeof WorkspaceInputSchema>
export type PreviousBackupRecovery = z.infer<typeof PreviousBackupRecoveryInputSchema>
export type LedgerObservationInput = z.infer<typeof ObservationInputSchema>
export type LedgerAdoptionInput = z.infer<typeof AdoptionInputSchema>
export type ObservationRole = (typeof observationRoles)[number]
export type PublicationPhase = keyof typeof publicationPhaseRanks
export type LedgerRunStatus = "pending" | "committed" | "failed" | "interrupted"
export type LedgerAdoptionStatus =
  | "active"
  | "superseded"
  | (typeof adoptionSettledStatuses)[number]

export class LedgerError extends Error {
  override readonly name = "LedgerError"
  readonly reason: string

  constructor(reason: string) {
    super(reason)
    this.reason = reason
  }
}

export type LedgerRun = {
  readonly id: string
  readonly parentRunId: string | null
  readonly settledAt: string | null
  readonly startedAt: string
  readonly status: LedgerRunStatus
  readonly workspaceId: string
}
export type LedgerObservation = LedgerObservationInput & {
  readonly observedAt: string
  readonly runId: string
}
export type LedgerBaseline = {
  readonly observations: readonly LedgerObservation[]
  readonly run: LedgerRun
}
export type LedgerHistoryCandidate = {
  readonly historyNumber: string | null
  readonly productMappingKey: string | null
  readonly structuralFingerprint: string | null
}
export type LedgerInterruptedRun = {
  readonly lastPhase: PublicationPhase | null
  readonly run: LedgerRun
}
export type LedgerAdoption = LedgerAdoptionInput & {
  readonly adoptedAt: string
  readonly status: LedgerAdoptionStatus
  readonly supersededById: string | null
  readonly supersedesId: string | null
}
export type LedgerBackupReport = {
  readonly backupPath: string
  readonly integrity: "ok"
  readonly pageCount: number
  readonly previousPath: string | null
  readonly schemaVersion: number
  readonly verifiedAt: string
}
export type LedgerRuntimeFacts = {
  readonly databasePath: string
  readonly foreignKeys: boolean
  readonly journalMode: string
  readonly schemaVersion: number
  readonly sqliteVersion: string
  readonly synchronous: string
  readonly trustedSchema: boolean
}
export type LedgerRecoveryReason =
  | "corrupt_no_valid_backup"
  | "migration_failed"
  | "schema_malformed"
  | "schema_newer_than_supported"
export type LedgerBackupGeneration = "current" | "previous"

export type ProvenanceLedger = {
  readonly recordManagedOperation: (input: unknown) => void
  readonly getManagedOperations: (workspaceId: string) => readonly ManagedOperation[]
  readonly resolveManagedOperation: (operationId: string) => void
  readonly retireManagedOperation: (operationId: string) => void
  readonly captureLabelAuthority: (
    workspaceId: string,
    relativePaths: readonly string[],
  ) => ManagedAuthoritySnapshot
  readonly restoreLabelAuthority: (input: unknown) => void
  readonly enrollManagedWorkspace: (input: unknown) => void
  readonly rebindManagedActiveRoot: (input: unknown) => void
  readonly registerManagedTemplate: (input: unknown) => void
  readonly undoManagedTemplate: (input: unknown) => void
  readonly getLatestTemplateVersion: (workspaceId: string) => ManagedTemplateVersion | null
  readonly adoptHistory: (input: unknown) => LedgerAdoption
  readonly beginRun: (input: unknown) => LedgerRun
  readonly close: () => void
  readonly commitRun: (runId: string) => LedgerRun
  readonly commitRunWithAbsorptions: (runId: string, adoptionIds: readonly string[]) => LedgerRun
  readonly commitPublishedRun: (input: unknown) => LedgerRun
  readonly commitWorkspaceMigration: (input: unknown) => LedgerRun
  readonly createVerifiedBackup: () => Promise<LedgerBackupReport>
  readonly createWorkspace: (input: unknown) => LedgerWorkspace
  readonly failRun: (runId: string) => LedgerRun
  readonly getActiveAdoption: (workspaceId: string, labelKey: string) => LedgerAdoption | null
  readonly getLatestAcceptedAdoption: (
    workspaceId: string,
    labelKey: string,
  ) => LedgerAdoption | null
  readonly getLatestPublishedHistory: (
    workspaceId: string,
    labelKey: string,
  ) => LedgerHistoryCandidate | null
  readonly getActiveBaseline: (workspaceId: string) => LedgerBaseline | null
  readonly getAdoption: (adoptionId: string) => LedgerAdoption | null
  readonly getInterruptedRuns: (workspaceId: string) => readonly LedgerInterruptedRun[]
  readonly getPublicationPhase: (runId: string) => PublicationPhase | null
  readonly getPublicationEntry: (
    runId: string,
  ) => z.infer<typeof PublicationEntryInputSchema> | null
  readonly getPreviousBackupRecovery: (workspaceId: string) => PreviousBackupRecovery | null
  readonly getRun: (runId: string) => LedgerRun | null
  readonly getRunObservations: (runId: string) => readonly LedgerObservation[]
  readonly getWorkspace: (workspaceId: string) => LedgerWorkspace | null
  readonly getWorkspaceForOriginalRoot: (originalRoot: string) => LedgerWorkspace | null
  readonly interruptRun: (runId: string) => LedgerRun
  readonly recordObservations: (runId: string, observations: unknown) => number
  readonly recordPublicationPhase: (input: unknown) => void
  readonly bindPreviousBackupRecovery: (input: unknown) => PreviousBackupRecovery
  readonly runtimeFacts: () => LedgerRuntimeFacts
  readonly schemaColumns: () => readonly string[]
  readonly settleAdoption: (input: unknown) => LedgerAdoption
}
export type LedgerOpenResult =
  | {
      readonly kind: "ready"
      readonly ledger: ProvenanceLedger
      readonly quarantinedPaths: readonly string[]
      readonly restoredFromBackup: boolean
      readonly restoredGeneration: LedgerBackupGeneration | null
      readonly schemaVersion: number
    }
  | {
      readonly kind: "recovery_required"
      readonly quarantinedPaths: readonly string[]
      readonly reason: LedgerRecoveryReason
    }
