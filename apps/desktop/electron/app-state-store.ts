import { randomUUID } from "node:crypto"
import { access, mkdir, open, rename, rm } from "node:fs/promises"
import path from "node:path"
import { z } from "zod"
import { readRegularFileWithinLimit } from "../../../src/bounded-file-read.ts"
import { type ProductMappingBinding, productMappingLabelKey } from "../../../src/product-mapping.ts"
import type {
  DesktopAutoExceptionRelease,
  DesktopExclusionEntry,
  DesktopKnownWorkspace,
  DesktopProductLink,
  DesktopProductLinkRequest,
  DesktopValidationResult,
} from "./contracts.ts"

const maximumStateFileBytes = 64 * 1024 * 1024
const maximumPathCharacters = 4096
const maximumRelativeLabelPathCharacters = 1024
const PathSchema = z.string().trim().min(1).max(maximumPathCharacters)
const WorkspaceIdSchema = z.string().regex(/^[0-9a-f]{32}$/u)
const SpeciesSchema = z.enum(["beef", "pork", "unknown"])
/** Portable relative `.lafx` path: forward slashes only, no drive, root, or dot segments. */
const RelativeLabelPathSchema = z
  .string()
  .trim()
  .min(1)
  .max(maximumRelativeLabelPathCharacters)
  .refine((value) => {
    const segments = value.split("/")
    return (
      value.toLocaleLowerCase("en-US").endsWith(".lafx") &&
      !value.includes("\\") &&
      !value.startsWith("/") &&
      !/^[A-Za-z]:/u.test(value) &&
      segments.every((segment) => segment !== "" && segment !== "." && segment !== "..")
    )
  })
const ProductIdentitySchema = z.strictObject({
  category: z.string().min(1).max(200),
  origin: z.string().min(1).max(200),
  productName: z.string().min(1).max(200),
})
const MappingSchema = z.strictObject({
  label: z.strictObject({ partName: z.string().min(1).max(200), species: SpeciesSchema }),
  target: ProductIdentitySchema,
})
const ExclusionSchema = z.strictObject({
  registeredAt: z.iso.datetime(),
  relativePath: RelativeLabelPathSchema,
  workspaceId: WorkspaceIdSchema,
})
const AutoExceptionReleaseSchema = z.strictObject({
  modifiedAt: z.iso.datetime(),
  relativePath: RelativeLabelPathSchema,
  releasedAt: z.iso.datetime(),
  workspaceId: WorkspaceIdSchema,
})
const ProductLinkLabelSchema = z.strictObject({
  partName: z.string().min(1).max(200),
  relativePath: RelativeLabelPathSchema,
  species: SpeciesSchema,
})
const ProductLinkRequestSchema = z.strictObject({
  label: ProductLinkLabelSchema,
  target: ProductIdentitySchema,
  workspaceId: WorkspaceIdSchema,
})
const ProductLinkSchema = ProductLinkRequestSchema.extend({ linkedAt: z.iso.datetime() })
export const ManagedAppStateScopeSchema = z.strictObject({
  workspaceId: WorkspaceIdSchema,
  relativePaths: z.array(RelativeLabelPathSchema),
  exclusions: z.array(ExclusionSchema),
  productLinks: z.array(ProductLinkSchema),
})
export type ManagedAppStateScope = z.infer<typeof ManagedAppStateScopeSchema>

export function managedAppStateScope(
  state: PersistedAppState,
  workspaceId: string,
  relativePaths: readonly string[],
): ManagedAppStateScope {
  const paths = new Set(relativePaths)
  return {
    workspaceId,
    relativePaths: [...relativePaths],
    exclusions: state.exclusions.filter(
      (item) => item.workspaceId === workspaceId && paths.has(item.relativePath),
    ),
    productLinks: state.productLinks.filter(
      (item) => item.workspaceId === workspaceId && paths.has(item.label.relativePath),
    ),
  }
}
const KnownWorkspaceSchema = z.strictObject({
  labelFolder: PathSchema,
  lastSeenAt: z.iso.datetime(),
  workspaceId: WorkspaceIdSchema,
})
const HistorySourceKindSchema = z.enum(["adoption", "embedded", "external", "xlsx"])
const FailureSchema = z.strictObject({
  historyNumber: z.string().min(1).max(100).optional(),
  historySource: HistorySourceKindSchema.optional(),
  provider: z.enum(["meatwatch_import", "mtrace_domestic"]).optional(),
  reason: z.enum([
    "ambiguous_slaughter_dates",
    "editable_fields_not_unique",
    "history_lookup_failed",
    "history_number_not_registered",
    "history_number_other_product",
    "label_content_changed",
    "label_deleted",
    "label_history_scope_changed",
    "label_not_registered",
    "label_read_only",
    "label_species_conflict",
    "invalid_history_number",
    "invalid_source",
    "manufacturing_before_slaughter",
    "maximum_expiry_too_close",
    "post_edit_validation_failed",
    "printed_duration_missing",
    "printed_duration_malformed",
    "printed_duration_conflict",
    "value_too_long",
  ]),
  relativePath: PathSchema,
})
const HistorySourceSchema = z.strictObject({
  expiryRule: z
    .strictObject({
      note: z.enum(["default_rule", "template_rule_over_label"]),
      periodEnd: z.enum(["day_before", "same_day"]),
    })
    .optional(),
  relativePath: PathSchema,
  replacedManualHistoryNumber: z.string().min(1).max(100).optional(),
  source: HistorySourceKindSchema,
})
const NoticeSchema = z.strictObject({
  daysRemaining: z.number().int().safe(),
  historyNumber: z.string().min(1).max(100),
  maximumExpiry: z.iso.date(),
  message: z.string().min(1).max(1000),
  partName: z.string().min(1).max(200),
  practicalExpiry: z.iso.date(),
  severity: z.enum(["expired", "warning"]),
})
const CorrectionOutcomeSchema = z.strictObject({
  appliedHistoryNumber: z.string().min(1).max(100).nullable(),
  relativePath: RelativeLabelPathSchema,
  requestedHistoryNumber: z.string().min(1).max(100),
  status: z.enum(["applied", "not_applied", "not_published"]),
})
const CompletedResultSchema = z.strictObject({
  archivedCount: z.number().int().safe().nonnegative(),
  archivedPath: PathSchema.nullable().optional(),
  correction: CorrectionOutcomeSchema.optional(),
  editedCount: z.number().int().safe().nonnegative(),
  readyFiles: z.array(RelativeLabelPathSchema).optional(),
  splitFoldersAvailable: z.boolean().optional(),
  excludedLabelPaths: z.array(RelativeLabelPathSchema).optional(),
  failedFiles: z.array(FailureSchema),
  historySources: z.array(HistorySourceSchema),
  kind: z.literal("completed").optional(),
  modifiedFiles: z.array(PathSchema),
  outputPath: PathSchema.nullable(),
  replacementList: z.array(NoticeSchema),
})
const CompletionSchema = z.strictObject({
  archivedPath: PathSchema.nullable(),
  completedAt: z.iso.datetime(),
  id: z.uuid(),
  mode: z.enum(["bulk", "individual"]),
  result: CompletedResultSchema,
  workspaceId: WorkspaceIdSchema.optional(),
})
const AppStateSchema = z.strictObject({
  autoExceptionReleases: z.array(AutoExceptionReleaseSchema).default([]),
  completionHistory: z.array(CompletionSchema),
  exclusions: z.array(ExclusionSchema).default([]),
  mappings: z.array(MappingSchema),
  productLinks: z.array(ProductLinkSchema).default([]),
  version: z.literal(1),
  workspaces: z.array(KnownWorkspaceSchema).default([]),
})
const RelativeLabelPathListSchema = z
  .array(RelativeLabelPathSchema)
  .max(512)
  .refine((paths) => new Set(paths).size === paths.length, {
    message: "Duplicate excluded label path",
  })

type CompletedResult = Extract<DesktopValidationResult, { readonly kind: "completed" }>
export type PersistedCompletion = {
  readonly archivedPath: string | null
  readonly completedAt: string
  readonly id: string
  readonly mode: "bulk" | "individual"
  readonly result: Omit<CompletedResult, "kind">
  readonly workspaceId?: string
}
export type PersistedAppState = {
  readonly autoExceptionReleases: readonly DesktopAutoExceptionRelease[]
  readonly completionHistory: readonly PersistedCompletion[]
  readonly exclusions: readonly DesktopExclusionEntry[]
  /** Legacy unscoped bindings; shown for review, never passed to matching without confirmation. */
  readonly mappings: readonly ProductMappingBinding[]
  readonly productLinks: readonly DesktopProductLink[]
  readonly version: 1
  readonly workspaces: readonly DesktopKnownWorkspace[]
}
export type AppStateStore = {
  readonly restoreManagedScope: (input: unknown) => Promise<PersistedAppState>
  readonly appendCompletion: (entry: unknown) => Promise<PersistedAppState>
  readonly clearCompletionHistory: () => Promise<PersistedAppState>
  readonly listExclusions: (workspaceId: string) => Promise<readonly DesktopExclusionEntry[]>
  readonly listProductLinks: (workspaceId: string) => Promise<readonly DesktopProductLink[]>
  readonly read: (mode?: "readonly") => Promise<PersistedAppState>
  readonly recordWorkspace: (workspace: {
    readonly labelFolder: string
    readonly workspaceId: string
  }) => Promise<PersistedAppState>
  readonly relocateCompletionOutputs: (
    moves: readonly { readonly fromPath: string; readonly toPath: string }[],
  ) => Promise<PersistedAppState>
  readonly removeLegacyMapping: (label: unknown) => Promise<PersistedAppState>
  readonly removeProductLink: (
    workspaceId: string,
    relativePath: string,
  ) => Promise<PersistedAppState>
  readonly replaceExclusions: (
    workspaceId: string,
    relativePaths: readonly string[],
  ) => Promise<PersistedAppState>
  /** Keeps a manual exception after the label was edited again (renews its registration). */
  readonly renewExclusion: (workspaceId: string, relativePath: string) => Promise<PersistedAppState>
  /** Keeps a label out of the 60-day exception group while it has this modification time. */
  readonly releaseAutoException: (
    workspaceId: string,
    relativePath: string,
    modifiedAt: string,
  ) => Promise<PersistedAppState>
  readonly upsertMapping: (binding: unknown) => Promise<PersistedAppState>
  readonly upsertProductLink: (
    link: DesktopProductLinkRequest & { readonly workspaceId: string },
  ) => Promise<PersistedAppState>
}

const stateTransactions = new Map<string, Promise<void>>()
const emptyState: PersistedAppState = {
  autoExceptionReleases: [],
  completionHistory: [],
  exclusions: [],
  mappings: [],
  productLinks: [],
  version: 1,
  workspaces: [],
}

export function createAppStateStore(statePath: string): AppStateStore {
  const read = (mode?: "readonly") => withTransaction(statePath, () => readState(statePath, mode))
  const update = (change: (state: PersistedAppState) => PersistedAppState) =>
    withTransaction(statePath, async () => {
      const next = change(await readState(statePath))
      await persistState(statePath, next)
      return next
    })
  return {
    restoreManagedScope: async (input) => {
      const scope = ManagedAppStateScopeSchema.parse(input)
      const paths = new Set(scope.relativePaths)
      if (
        scope.exclusions.some(
          (item) => item.workspaceId !== scope.workspaceId || !paths.has(item.relativePath),
        ) ||
        scope.productLinks.some(
          (item) => item.workspaceId !== scope.workspaceId || !paths.has(item.label.relativePath),
        )
      )
        throw new TypeError("Application state is outside the restore scope")
      return update((state) => ({
        ...state,
        exclusions: [
          ...state.exclusions.filter(
            (item) => item.workspaceId !== scope.workspaceId || !paths.has(item.relativePath),
          ),
          ...scope.exclusions,
        ],
        productLinks: [
          ...state.productLinks.filter(
            (item) => item.workspaceId !== scope.workspaceId || !paths.has(item.label.relativePath),
          ),
          ...scope.productLinks,
        ],
      }))
    },
    appendCompletion: async (entry) => {
      const parsed = CompletionSchema.parse(entry) as PersistedCompletion
      return update((state) => ({
        ...state,
        completionHistory: [parsed, ...state.completionHistory],
      }))
    },
    clearCompletionHistory: () => update((state) => ({ ...state, completionHistory: [] })),
    listExclusions: async (workspaceId) =>
      (await read()).exclusions.filter((entry) => entry.workspaceId === workspaceId),
    listProductLinks: async (workspaceId) =>
      (await read()).productLinks.filter((link) => link.workspaceId === workspaceId),
    read,
    recordWorkspace: async (workspace) => {
      const parsed = KnownWorkspaceSchema.parse({
        ...workspace,
        lastSeenAt: new Date().toISOString(),
      })
      return update((state) => ({
        ...state,
        workspaces: [
          parsed,
          ...state.workspaces.filter((known) => known.workspaceId !== parsed.workspaceId),
        ],
      }))
    },
    relocateCompletionOutputs: (moves) =>
      withTransaction(statePath, async () => {
        const state = await readState(statePath)
        const destinations = new Map(moves.map((move) => [pathKey(move.fromPath), move.toPath]))
        const completionHistory = await Promise.all(
          state.completionHistory.map(async (entry) => {
            const outputPath = entry.result.outputPath
            if (outputPath === null) return entry
            const relocated = destinations.get(pathKey(outputPath))
            if (relocated === undefined) return entry
            if (!(await exists(relocated))) return entry
            return {
              ...entry,
              archivedPath: path.dirname(relocated),
              result: { ...entry.result, outputPath: relocated },
            }
          }),
        )
        const next = { ...state, completionHistory }
        await persistState(statePath, next)
        return next
      }),
    removeLegacyMapping: async (label) => {
      const parsed = MappingSchema.shape.label.parse(label)
      return update((state) => ({
        ...state,
        mappings: state.mappings.filter(
          (item) => productMappingLabelKey(item.label) !== productMappingLabelKey(parsed),
        ),
      }))
    },
    removeProductLink: async (workspaceId, relativePath) => {
      const parsedWorkspaceId = WorkspaceIdSchema.parse(workspaceId)
      const parsedPath = RelativeLabelPathSchema.parse(relativePath)
      return update((state) => ({
        ...state,
        productLinks: state.productLinks.filter(
          (link) =>
            !(link.workspaceId === parsedWorkspaceId && link.label.relativePath === parsedPath),
        ),
      }))
    },
    replaceExclusions: async (workspaceId, relativePaths) => {
      const parsedWorkspaceId = WorkspaceIdSchema.parse(workspaceId)
      const parsedPaths = RelativeLabelPathListSchema.parse(relativePaths)
      const registeredAt = new Date().toISOString()
      return update((state) => {
        const existing = new Map(
          state.exclusions
            .filter((entry) => entry.workspaceId === parsedWorkspaceId)
            .map((entry) => [entry.relativePath, entry]),
        )
        return {
          ...state,
          exclusions: [
            ...state.exclusions.filter((entry) => entry.workspaceId !== parsedWorkspaceId),
            ...parsedPaths.map(
              (relativePath): DesktopExclusionEntry =>
                existing.get(relativePath) ?? {
                  registeredAt,
                  relativePath,
                  workspaceId: parsedWorkspaceId,
                },
            ),
          ],
        }
      })
    },
    renewExclusion: async (workspaceId, relativePath) => {
      const parsedWorkspaceId = WorkspaceIdSchema.parse(workspaceId)
      const parsedPath = RelativeLabelPathSchema.parse(relativePath)
      const registeredAt = new Date().toISOString()
      return update((state) => {
        if (
          !state.exclusions.some(
            (entry) => entry.workspaceId === parsedWorkspaceId && entry.relativePath === parsedPath,
          )
        )
          throw new TypeError("The label is not an exception label")
        return {
          ...state,
          exclusions: state.exclusions.map((entry) =>
            entry.workspaceId === parsedWorkspaceId && entry.relativePath === parsedPath
              ? { ...entry, registeredAt }
              : entry,
          ),
        }
      })
    },
    releaseAutoException: async (workspaceId, relativePath, modifiedAt) => {
      const parsed = AutoExceptionReleaseSchema.parse({
        modifiedAt,
        relativePath,
        releasedAt: new Date().toISOString(),
        workspaceId,
      })
      return update((state) => ({
        ...state,
        autoExceptionReleases: [
          ...state.autoExceptionReleases.filter(
            (item) =>
              !(
                item.workspaceId === parsed.workspaceId && item.relativePath === parsed.relativePath
              ),
          ),
          parsed,
        ],
      }))
    },
    upsertMapping: async (binding) => {
      const parsed = MappingSchema.parse(binding) as ProductMappingBinding
      return update((state) => ({
        ...state,
        mappings: [
          ...state.mappings.filter(
            (item) => productMappingLabelKey(item.label) !== productMappingLabelKey(parsed.label),
          ),
          parsed,
        ],
      }))
    },
    upsertProductLink: async (link) => {
      const parsed = ProductLinkSchema.parse({
        ...ProductLinkRequestSchema.parse(link),
        linkedAt: new Date().toISOString(),
      })
      return update((state) => ({
        ...state,
        productLinks: [
          ...state.productLinks.filter(
            (item) =>
              !(
                item.workspaceId === parsed.workspaceId &&
                item.label.relativePath === parsed.label.relativePath
              ),
          ),
          parsed,
        ],
      }))
    },
  }
}

function pathKey(value: string): string {
  const normalized = path.normalize(path.resolve(value))
  return process.platform === "win32" ? normalized.toLocaleLowerCase("en-US") : normalized
}

async function readState(statePath: string, mode?: "readonly"): Promise<PersistedAppState> {
  if (mode !== "readonly") await restoreBackup(statePath)
  const sourcePath =
    mode === "readonly" && !(await exists(statePath)) && (await exists(`${statePath}.bak`))
      ? `${statePath}.bak`
      : statePath
  const source = await readRegularFileWithinLimit(sourcePath, maximumStateFileBytes)
  if (!source.ok) {
    if (source.reason === "unreadable" && !(await exists(sourcePath))) return emptyState
    throw new Error("Stored app state is not a bounded regular file")
  }
  return AppStateSchema.parse(JSON.parse(source.bytes.toString("utf8"))) as PersistedAppState
}

async function persistState(statePath: string, state: PersistedAppState): Promise<void> {
  const directory = path.dirname(statePath)
  const temporaryPath = `${statePath}.${randomUUID()}.tmp`
  const backupPath = `${statePath}.bak`
  await mkdir(directory, { recursive: true })
  await restoreBackup(statePath)
  const bytes = Buffer.from(`${JSON.stringify(state, null, 2)}\n`)
  if (bytes.byteLength > maximumStateFileBytes) throw new Error("App state size limit exceeded")
  try {
    const temporary = await open(temporaryPath, "wx", 0o600)
    try {
      await temporary.writeFile(bytes)
      await temporary.sync()
    } finally {
      await temporary.close()
    }
    await rm(backupPath, { force: true })
    let moved = false
    try {
      await rename(statePath, backupPath)
      moved = true
    } catch (error) {
      if (!isMissing(error)) throw error
    }
    try {
      await rename(temporaryPath, statePath)
    } catch (error) {
      if (moved) await rename(backupPath, statePath)
      throw error
    }
    await syncDirectory(directory)
    if (moved) {
      await rm(backupPath, { force: true })
      await syncDirectory(directory)
    }
  } catch (error) {
    await rm(temporaryPath, { force: true })
    throw error
  }
}

async function restoreBackup(statePath: string): Promise<void> {
  if (await exists(statePath)) return
  try {
    await rename(`${statePath}.bak`, statePath)
  } catch (error) {
    if (!isMissing(error)) throw error
  }
}

function exists(filePath: string): Promise<boolean> {
  return access(filePath).then(
    () => true,
    () => false,
  )
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT"
}

async function syncDirectory(directory: string): Promise<void> {
  try {
    const handle = await open(directory, "r")
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "EINVAL" || error.code === "EISDIR" || error.code === "EPERM")
    ) {
      return
    }
    throw error
  }
}

async function withTransaction<Result>(
  statePath: string,
  operation: () => Promise<Result>,
): Promise<Result> {
  const previous = stateTransactions.get(statePath) ?? Promise.resolve()
  const gate = Promise.withResolvers<void>()
  const current = previous.then(() => gate.promise)
  stateTransactions.set(statePath, current)
  await previous
  try {
    return await operation()
  } finally {
    gate.resolve()
    if (stateTransactions.get(statePath) === current) stateTransactions.delete(statePath)
  }
}
