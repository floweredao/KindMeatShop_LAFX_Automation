import { mkdir, realpath } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { z } from "zod"
import { type LabelFile, scanLabelFolder } from "../../../src/label-inventory.ts"
import {
  managedDirectory,
  managedExists,
  managedReadImage,
  syncManagedDirectory,
  writeManagedExclusive,
} from "../../../src/managed-label-journal.ts"
import {
  type ManagedLabelTransaction,
  prepareManagedLabelPublication,
} from "../../../src/managed-label-publication.ts"
import {
  createAppStateStore,
  type ManagedAppStateScope,
  ManagedAppStateScopeSchema,
  managedAppStateScope,
} from "./app-state-store.ts"
import { ManagedAuthoritySnapshotSchema } from "./managed-label-authority-schemas.ts"
import type { ProvenanceLedger } from "./provenance-ledger.ts"
import { ObservationInputSchema } from "./provenance-ledger-contracts.ts"

export type ManagedLabelStore = {
  readonly activeRoot: string
  readonly activeUnavailable?: boolean
  readonly appStatePath: string
  readonly ledger: ProvenanceLedger
  readonly storeRoot: string
  readonly templateRoot: string
  readonly workspaceId: string
}
export const BackupMetadataSchema = z.strictObject({
  reason: z.enum(["validation", "restore", "migration"]),
  authority: ManagedAuthoritySnapshotSchema,
  appState: ManagedAppStateScopeSchema,
  afterAppState: ManagedAppStateScopeSchema.nullable(),
  files: z.array(
    z.strictObject({
      relativePath: ObservationInputSchema.shape.relativePath,
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      size: z.number().int().nonnegative(),
    }),
  ),
})
export type BackupMetadata = z.infer<typeof BackupMetadataSchema>

export class ManagedLabelError extends Error {
  override readonly name = "ManagedLabelError"
  constructor(
    readonly reason: string,
    readonly evidencePath: string,
  ) {
    super(reason)
  }
}

/**
 * The sync boundary comes from this path's own ancestors: Node 22+ on Windows returns mkdir's
 * first created directory as `\\?\C:\...`, which never equals a plain `dirname` of the input.
 */
export async function createManagedDirectory(path: string): Promise<void> {
  const target = resolve(path)
  let boundary = target
  while (!(await managedExists(boundary)) && dirname(boundary) !== boundary)
    boundary = dirname(boundary)
  await mkdir(target, { recursive: true, mode: 0o700 })
  if (boundary === target) return
  let cursor = target
  while (true) {
    await syncManagedDirectory(cursor)
    if (cursor === boundary) return
    cursor = dirname(cursor)
  }
}

export async function managedScan(root: string, allowEmpty = false): Promise<readonly LabelFile[]> {
  const scan = await scanLabelFolder(root)
  if (!scan.ok && allowEmpty && scan.error.kind === "no_label_files") return []
  if (!scan.ok) throw new ManagedLabelError(scan.error.kind, root)
  return scan.labels
}

export async function copyManagedLabels(
  labels: readonly LabelFile[],
  destination: string,
): Promise<void> {
  await createManagedDirectory(destination)
  for (const label of labels) {
    const target = join(destination, ...label.relativePath.split("/"))
    const parent = dirname(target)
    await createManagedDirectory(parent)
    await managedDirectory(await realpath(parent))
    const bytes = await managedReadImage(label.absolutePath, {
      sha256: label.sha256,
      size: label.size,
    })
    await writeManagedExclusive(target, bytes)
    await syncManagedDirectory(parent)
  }
  await syncManagedDirectory(destination)
}

export function backupRoot(store: ManagedLabelStore, id: string): string {
  return join(store.storeRoot, "backups", id)
}

/** The durable DB receipt is the hash anchor; neither a directory listing nor a JSON file is authority. */
export async function prepareManagedBackup(
  store: ManagedLabelStore,
  input: {
    readonly operationId: string
    readonly reason: BackupMetadata["reason"]
    readonly labels: readonly LabelFile[]
    readonly replacements: readonly { readonly relativePath: string; readonly bytes: Uint8Array }[]
    readonly restoreAdditions?: readonly {
      readonly relativePath: string
      readonly bytes: Uint8Array
    }[]
    readonly afterAppState?: ManagedAppStateScope
  },
): Promise<ManagedLabelTransaction> {
  const relativePaths = [
    ...new Set([
      ...input.labels.map((label) => label.relativePath),
      ...(input.afterAppState?.relativePaths ?? []),
    ]),
  ]
  const appState = await createAppStateStore(store.appStatePath).read()
  const metadata: BackupMetadata = {
    reason: input.reason,
    authority: store.ledger.captureLabelAuthority(store.workspaceId, relativePaths),
    appState: managedAppStateScope(appState, store.workspaceId, relativePaths),
    afterAppState: input.afterAppState ?? null,
    files: input.labels.map(({ relativePath, sha256, size }) => ({ relativePath, sha256, size })),
  }
  const backup = backupRoot(store, input.operationId)
  await copyManagedLabels(input.labels, join(backup, "labels"))
  await writeManagedExclusive(join(backup, "metadata.json"), Buffer.from(JSON.stringify(metadata)))
  await syncManagedDirectory(backup)
  const operationDirectory = join(store.storeRoot, "operations")
  await createManagedDirectory(operationDirectory)
  const prepared = await prepareManagedLabelPublication({
    activeRoot: store.activeRoot,
    operationDirectory,
    operationId: input.operationId,
    expectedLabels: input.labels,
    replacements: input.replacements,
    ...(input.restoreAdditions === undefined ? {} : { restoreAdditions: input.restoreAdditions }),
  })
  if (!prepared.ok) throw new ManagedLabelError(prepared.error.reason, prepared.error.operationPath)
  store.ledger.recordManagedOperation({
    operationId: input.operationId,
    workspaceId: store.workspaceId,
    receipt: prepared.value.receipt,
    metadata: JSON.stringify(metadata),
    createdAt: new Date().toISOString(),
  })
  return prepared.value
}

const blockedReasonGuidance: Readonly<Record<string, string>> = {
  source_changed: "작업 중에 라벨 폴더나 이력번호 XLSX가 바뀌었습니다. 파일을 닫고 다시 시도하세요",
  source_snapshot_missing: "작업 시작 때의 파일 기록이 없습니다. 다시 시도하세요",
  legacy_membership_changed:
    "처음 등록한 뒤 라벨 폴더에 라벨이 추가되거나 지워졌습니다. 라벨 목록을 처음과 같게 맞추세요",
  managed_root_identity_changed:
    "라벨 폴더가 다른 폴더로 바뀌었습니다. 설정에서 원래 라벨 폴더를 고르세요",
  legacy_current_unavailable: "이전에 쓰던 라벨 폴더를 찾을 수 없습니다",
  unsupported_entry: "라벨 폴더 안에 읽을 수 없는 항목이 있습니다",
  unsafe_symbolic_link: "라벨 폴더 안에 바로가기 연결이 있습니다",
  label_file_changed:
    "확인하는 동안 라벨 파일이 바뀌었습니다. 라벨 프로그램을 닫고 다시 시도하세요",
  unreadable_folder: "라벨 폴더를 읽을 수 없습니다",
}

/** The reason is shown so a stopped run can be diagnosed from the screen alone. */
export function blockedReasonText(reason: string): string {
  return blockedReasonGuidance[reason] ?? `알 수 없는 원인 ${reason}`
}

export function managedBlocked(error: unknown) {
  if (!(error instanceof Error)) throw error
  if (error instanceof ManagedLabelError && error.reason === "active_root_unavailable")
    return {
      kind: "blocked" as const,
      reason: error.reason,
      message: `라벨 폴더를 원래 위치로 다시 연결한 뒤 복원하세요. 백업은 보존했습니다: ${error.evidencePath}`,
    }
  return {
    kind: "blocked" as const,
    reason: error instanceof ManagedLabelError ? error.reason : "managed_operation_failed",
    message:
      error instanceof ManagedLabelError
        ? `라벨 작업을 중단했습니다. 원인: ${blockedReasonText(error.reason)}. 파일과 복구 자료를 보존했습니다: ${error.evidencePath}`
        : "라벨 작업을 완료하지 못했습니다. 파일 상태와 보존된 복구 자료를 확인하세요.",
  }
}
