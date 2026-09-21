import { readdir, rm } from "node:fs/promises"
import { join } from "node:path"
import {
  type ManagedLabelTransaction,
  recoverManagedLabelPublication,
} from "../../../src/managed-label-publication.ts"
import {
  createAppStateStore,
  type ManagedAppStateScope,
  managedAppStateScope,
} from "./app-state-store.ts"
import {
  type BackupMetadata,
  BackupMetadataSchema,
  backupRoot,
  createManagedDirectory,
  ManagedLabelError,
  type ManagedLabelStore,
} from "./managed-label-backup-capture.ts"

function comparableScope(scope: ManagedAppStateScope): string {
  return JSON.stringify({
    ...scope,
    relativePaths: [...scope.relativePaths].sort(),
    exclusions: [...scope.exclusions].sort((a, b) => a.relativePath.localeCompare(b.relativePath)),
    productLinks: [...scope.productLinks].sort((a, b) =>
      a.label.relativePath.localeCompare(b.label.relativePath),
    ),
  })
}

async function recoverAppState(
  store: ManagedLabelStore,
  metadata: BackupMetadata,
  committed: boolean,
): Promise<void> {
  const after = metadata.afterAppState
  if (after === null) return
  const stateStore = createAppStateStore(store.appStatePath)
  const before = managedAppStateScope(
    {
      ...(await stateStore.read()),
      exclusions: metadata.appState.exclusions,
      productLinks: metadata.appState.productLinks,
    },
    store.workspaceId,
    after.relativePaths,
  )
  const current = managedAppStateScope(
    await stateStore.read(),
    store.workspaceId,
    after.relativePaths,
  )
  const desired = committed ? after : before
  if (comparableScope(current) === comparableScope(desired)) return
  if (comparableScope(current) !== comparableScope(committed ? before : after))
    throw new ManagedLabelError("app_state_changed", store.appStatePath)
  await stateStore.restoreManagedScope(desired)
}

export async function recoverManagedOperations(store: ManagedLabelStore): Promise<void> {
  const operations = store.ledger.getManagedOperations(store.workspaceId)
  const operationDirectory = join(store.storeRoot, "operations")
  await createManagedDirectory(operationDirectory)
  for (const entry of await readdir(operationDirectory, { withFileTypes: true })) {
    if (operations.some((operation) => operation.operationId === entry.name)) continue
    const path = join(operationDirectory, entry.name)
    if (!entry.isDirectory() || entry.isSymbolicLink())
      throw new ManagedLabelError("unowned_operation_evidence", path)
    // Preparation without a DB row never entered apply. Any journal means the DB
    // may have lost a commit fact; a manifest on disk cannot recreate that authority.
    const artifacts = await readdir(path)
    if (artifacts.some((name) => name.endsWith(".json") && name !== "manifest.json"))
      throw new ManagedLabelError("operation_authority_missing", path)
  }
  for (const operation of operations) {
    if (operation.retired) {
      await rm(backupRoot(store, operation.operationId), { recursive: true, force: true })
      await rm(operation.receipt.operationPath, { recursive: true, force: true })
      continue
    }
    if (operation.resolved) continue
    const committed = store.ledger.getRun(operation.operationId)?.status === "committed"
    const metadata = BackupMetadataSchema.parse(JSON.parse(operation.metadata))
    const recovered = await recoverManagedLabelPublication({
      activeRoot: store.activeRoot,
      operationDirectory: join(store.storeRoot, "operations"),
      receipt: operation.receipt,
      decision: committed ? "committed" : "pending",
    })
    if (!recovered.ok)
      throw new ManagedLabelError(recovered.error.reason, recovered.error.operationPath)
    await recoverAppState(store, metadata, committed)
    store.ledger.resolveManagedOperation(operation.operationId)
  }
  await pruneManagedBackups(store)
}

export async function finishManagedOperation(
  store: ManagedLabelStore,
  transaction: ManagedLabelTransaction,
): Promise<void> {
  const committed = store.ledger.getRun(transaction.receipt.operationId)?.status === "committed"
  const result = committed ? await transaction.markCommitted() : await transaction.rollback()
  if (!result.ok) throw new ManagedLabelError(result.error.reason, result.error.operationPath)
  const operation = store.ledger
    .getManagedOperations(store.workspaceId)
    .find((item) => item.operationId === transaction.receipt.operationId)
  if (operation === undefined) throw new ManagedLabelError("operation_missing", store.storeRoot)
  await recoverAppState(
    store,
    BackupMetadataSchema.parse(JSON.parse(operation.metadata)),
    committed,
  )
  store.ledger.resolveManagedOperation(transaction.receipt.operationId)
  await pruneManagedBackups(store)
}

export async function pruneManagedBackups(store: ManagedLabelStore): Promise<void> {
  const completed = store.ledger
    .getManagedOperations(store.workspaceId)
    .filter(
      (item) =>
        item.resolved &&
        !item.retired &&
        store.ledger.getRun(item.operationId)?.status === "committed",
    )
  for (const old of completed.slice(30)) {
    // Only resolved, DB-committed operations are eligible. Pending evidence is never deleted.
    store.ledger.retireManagedOperation(old.operationId)
    await rm(backupRoot(store, old.operationId), { recursive: true, force: true })
    await rm(old.receipt.operationPath, { recursive: true, force: true })
  }
}
