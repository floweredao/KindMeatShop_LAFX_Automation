import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { managedReadImage } from "../../../src/managed-label-journal.ts"
import type { ManagedLabelTransaction } from "../../../src/managed-label-publication.ts"
import { createAppStateStore, type ManagedAppStateScope } from "./app-state-store.ts"
import type { DesktopLabelRestoreRequest, DesktopLabelRestoreResult } from "./contracts.ts"
import {
  BackupMetadataSchema,
  backupRoot,
  ManagedLabelError,
  type ManagedLabelStore,
  managedBlocked,
  managedScan,
  prepareManagedBackup,
} from "./managed-label-backup-capture.ts"
import { authorityRevision } from "./managed-label-backup-listing.ts"
import {
  finishManagedOperation,
  recoverManagedOperations,
} from "./managed-label-backup-recovery.ts"

export async function restoreManagedBackup(
  store: ManagedLabelStore,
  request: DesktopLabelRestoreRequest,
): Promise<DesktopLabelRestoreResult> {
  let transaction: ManagedLabelTransaction | undefined
  const operationId = randomUUID()
  try {
    await recoverManagedOperations(store)
    if (request.expectedAuthorityRevision !== (await authorityRevision(store)))
      throw new ManagedLabelError("stale_authority_revision", store.activeRoot)
    const backup = store.ledger
      .getManagedOperations(store.workspaceId)
      .find(
        (item) =>
          item.operationId === request.backupId &&
          item.resolved &&
          !item.retired &&
          store.ledger.getRun(item.operationId)?.status === "committed",
      )
    if (backup === undefined) throw new ManagedLabelError("backup_not_found", store.storeRoot)
    const metadata = BackupMetadataSchema.parse(JSON.parse(backup.metadata))
    const paths =
      request.scope.kind === "label"
        ? [request.scope.relativePath]
        : metadata.files.map((file) => file.relativePath)
    if (new Set(paths).size !== paths.length)
      throw new ManagedLabelError("duplicate_restore_path", backup.receipt.operationPath)
    const labels = await managedScan(store.activeRoot, true)
    const replacements = await Promise.all(
      paths.map(async (relativePath) => {
        const image = metadata.files.find((file) => file.relativePath === relativePath)
        if (image === undefined)
          throw new ManagedLabelError("restore_membership_changed", store.activeRoot)
        return {
          relativePath,
          bytes: await managedReadImage(
            join(backupRoot(store, backup.operationId), "labels", relativePath),
            image,
          ),
        }
      }),
    )
    const afterAppState: ManagedAppStateScope = {
      workspaceId: store.workspaceId,
      relativePaths: paths,
      exclusions: metadata.appState.exclusions.filter((item) => paths.includes(item.relativePath)),
      productLinks: metadata.appState.productLinks.filter((item) =>
        paths.includes(item.label.relativePath),
      ),
    }
    store.ledger.beginRun({ id: operationId, workspaceId: store.workspaceId })
    transaction = await prepareManagedBackup(store, {
      operationId,
      reason: "restore",
      labels,
      replacements: replacements.filter((replacement) =>
        labels.some((label) => label.relativePath === replacement.relativePath),
      ),
      restoreAdditions: replacements.filter(
        (replacement) => !labels.some((label) => label.relativePath === replacement.relativePath),
      ),
      afterAppState,
    })
    const applied = await transaction.apply()
    if (!applied.ok) throw new ManagedLabelError(applied.error.reason, applied.error.operationPath)
    await createAppStateStore(store.appStatePath).restoreManagedScope(afterAppState)
    store.ledger.restoreLabelAuthority({
      runId: operationId,
      snapshot: metadata.authority,
      relativePaths: paths,
    })
    await finishManagedOperation(store, transaction)
    return {
      kind: "restored",
      restoredRelativePaths: paths,
      message: "선택한 라벨과 당시 연결·제외 설정을 복원했습니다. 다시 검증한 뒤 사용하세요.",
    }
  } catch (error) {
    if (transaction !== undefined) {
      try {
        await finishManagedOperation(store, transaction)
      } catch (recoveryError) {
        return managedBlocked(recoveryError)
      }
    }
    if (store.ledger.getRun(operationId)?.status === "pending") store.ledger.failRun(operationId)
    return managedBlocked(error)
  }
}
