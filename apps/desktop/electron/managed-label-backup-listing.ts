import { createHash } from "node:crypto"
import { createAppStateStore, managedAppStateScope } from "./app-state-store.ts"
import type { DesktopLabelBackup, DesktopLabelBackupList } from "./contracts.ts"
import {
  BackupMetadataSchema,
  type ManagedLabelStore,
  managedBlocked,
  managedScan,
} from "./managed-label-backup-capture.ts"

export async function authorityRevision(store: ManagedLabelStore): Promise<string> {
  const labels = store.activeUnavailable === true ? [] : await managedScan(store.activeRoot, true)
  const baseline = store.ledger.getActiveBaseline(store.workspaceId)
  const paths = [
    ...new Set([
      ...labels.map((label) => label.relativePath),
      ...(baseline?.observations.map((observation) => observation.relativePath) ?? []),
    ]),
  ]
  return createHash("sha256")
    .update(
      JSON.stringify({
        activeRoot: store.activeRoot,
        activeUnavailable: store.activeUnavailable === true,
        workspaceId: store.workspaceId,
        baseline,
        authority: store.ledger.captureLabelAuthority(store.workspaceId, paths),
        files: labels.map(({ relativePath, sha256 }) => ({ relativePath, sha256 })),
        operations: store.ledger
          .getManagedOperations(store.workspaceId)
          .map(({ operationId, resolved, retired }) => ({ operationId, resolved, retired })),
        state: managedAppStateScope(
          await createAppStateStore(store.appStatePath).read("readonly"),
          store.workspaceId,
          paths,
        ),
      }),
    )
    .digest("hex")
}

export async function listManagedBackups(
  store: ManagedLabelStore,
): Promise<DesktopLabelBackupList> {
  try {
    const backups: DesktopLabelBackup[] = store.ledger
      .getManagedOperations(store.workspaceId)
      .filter(
        (item) =>
          item.resolved &&
          !item.retired &&
          store.ledger.getRun(item.operationId)?.status === "committed",
      )
      .slice(0, 30)
      .map((item) => {
        const metadata = BackupMetadataSchema.parse(JSON.parse(item.metadata))
        return {
          backupId: item.operationId,
          createdAt: item.createdAt,
          reason: metadata.reason,
          relativePaths: metadata.files.map((file) => file.relativePath),
        }
      })
    return { kind: "ready", backups, authorityRevision: await authorityRevision(store) }
  } catch (error) {
    return { kind: "unavailable", message: managedBlocked(error).message }
  }
}
