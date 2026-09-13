import { randomUUID } from "node:crypto"
import { access, mkdir, open, rename, rm } from "node:fs/promises"
import path from "node:path"
import { z } from "zod"
import { readRegularFileWithinLimit } from "../../../src/bounded-file-read.ts"
import { type ProductMappingBinding, productMappingLabelKey } from "../../../src/product-mapping.ts"
import type { DesktopValidationResult } from "./contracts.ts"

const maximumStateFileBytes = 64 * 1024 * 1024
const maximumPathCharacters = 4096
const PathSchema = z.string().trim().min(1).max(maximumPathCharacters)
const SpeciesSchema = z.enum(["beef", "pork", "unknown"])
const ProductIdentitySchema = z.strictObject({
  category: z.string().min(1).max(200),
  origin: z.string().min(1).max(200),
  productName: z.string().min(1).max(200),
})
const MappingSchema = z.strictObject({
  label: z.strictObject({ partName: z.string().min(1).max(200), species: SpeciesSchema }),
  target: ProductIdentitySchema,
})
const FailureSchema = z.strictObject({
  provider: z.enum(["meatwatch_import", "mtrace_domestic"]).optional(),
  reason: z.enum([
    "editable_fields_not_unique",
    "history_lookup_failed",
    "history_number_not_registered",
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
  relativePath: PathSchema,
  source: z.enum(["adoption", "embedded", "external", "xlsx"]),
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
const CompletedResultSchema = z.strictObject({
  archivedCount: z.number().int().safe().nonnegative(),
  archivedPath: PathSchema.nullable().optional(),
  editedCount: z.number().int().safe().nonnegative(),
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
})
const AppStateSchema = z.strictObject({
  completionHistory: z.array(CompletionSchema),
  mappings: z.array(MappingSchema),
  version: z.literal(1),
})

type CompletedResult = Extract<DesktopValidationResult, { readonly kind: "completed" }>
export type PersistedCompletion = {
  readonly archivedPath: string | null
  readonly completedAt: string
  readonly id: string
  readonly mode: "bulk" | "individual"
  readonly result: Omit<CompletedResult, "kind">
}
export type PersistedAppState = {
  readonly completionHistory: readonly PersistedCompletion[]
  readonly mappings: readonly ProductMappingBinding[]
  readonly version: 1
}
export type AppStateStore = {
  readonly appendCompletion: (entry: unknown) => Promise<PersistedAppState>
  readonly clearCompletionHistory: () => Promise<PersistedAppState>
  readonly read: () => Promise<PersistedAppState>
  readonly relocateCompletionOutputs: (
    moves: readonly { readonly fromPath: string; readonly toPath: string }[],
  ) => Promise<PersistedAppState>
  readonly upsertMapping: (binding: unknown) => Promise<PersistedAppState>
}

const stateTransactions = new Map<string, Promise<void>>()
const emptyState: PersistedAppState = { completionHistory: [], mappings: [], version: 1 }

export function createAppStateStore(statePath: string): AppStateStore {
  const read = () => withTransaction(statePath, () => readState(statePath))
  const update = (change: (state: PersistedAppState) => PersistedAppState) =>
    withTransaction(statePath, async () => {
      const next = change(await readState(statePath))
      await persistState(statePath, next)
      return next
    })
  return {
    appendCompletion: (entry) => {
      const parsed = CompletionSchema.parse(entry) as PersistedCompletion
      return update((state) => ({
        ...state,
        completionHistory: [parsed, ...state.completionHistory],
      }))
    },
    clearCompletionHistory: () => update((state) => ({ ...state, completionHistory: [] })),
    read,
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
    upsertMapping: (binding) => {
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
  }
}

function pathKey(value: string): string {
  const normalized = path.normalize(path.resolve(value))
  return process.platform === "win32" ? normalized.toLocaleLowerCase("en-US") : normalized
}

async function readState(statePath: string): Promise<PersistedAppState> {
  await restoreBackup(statePath)
  const source = await readRegularFileWithinLimit(statePath, maximumStateFileBytes)
  if (!source.ok) {
    if (source.reason === "unreadable" && !(await exists(statePath))) return emptyState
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
