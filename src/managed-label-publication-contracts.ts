import type { LabelFile } from "./label-inventory.ts"

export type ManagedLabelPublicationResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false
      readonly error: {
        readonly kind: "publication_blocked"
        readonly operationPath: string
        readonly reason: string
      }
    }

export type ManagedLabelReceipt = {
  readonly operationId: string
  readonly operationPath: string
  readonly manifestSha256: string
}

export type ManagedLabelStep = {
  readonly step:
    | "persist-preimage"
    | "persist-postimage"
    | "seal-manifest"
    | "journal"
    | "create-restore-directory"
    | "stage-replacement"
    | "replace-live"
    | "verify-applied"
    | "cleanup-temp"
  readonly path: string
}

export type ManagedLabelObserver = (step: ManagedLabelStep) => void | Promise<void>

export type PrepareManagedLabelPublicationInput = {
  readonly activeRoot: string
  readonly operationDirectory: string
  readonly operationId: string
  readonly expectedLabels: readonly LabelFile[]
  readonly replacements: readonly {
    readonly relativePath: string
    readonly bytes: Uint8Array
  }[]
  /** Explicit backup restore only; validation must keep the active membership fixed. */
  readonly restoreAdditions?: readonly {
    readonly relativePath: string
    readonly bytes: Uint8Array
  }[]
  readonly beforeStep?: ManagedLabelObserver
}

/**
 * The caller exclusively owns the managed root and serializes every handle/recovery call.
 * Persist a pending SQLite row with receipt before apply(). After apply succeeds, commit
 * SQLite, then markCommitted(). Never roll back an uncertain DB commit: query SQLite first.
 * A failed method preserves evidence and may have partially applied; use explicit recovery.
 * operationDirectory must already exist outside activeRoot. Both paths must have no symlink
 * components. Receipt is the manifest hash anchor and must be stored durably, not rebuilt
 * from an untrusted manifest. Images and journal remain after commit/rollback for audit.
 * Observers run BEFORE named transitions; throwing simulates interruption with no implicit
 * rollback. They are instrumentation, not a DB callback. Never commit SQLite in an observer.
 * This is per-file atomic replacement, not multi-file visibility isolation. The caller must
 * exclude external writers/readers requiring a consistent snapshot. No OS path API offers
 * a compare-and-swap against an adversary racing the final check and rename.
 */
export type ManagedLabelTransaction = {
  readonly receipt: ManagedLabelReceipt
  readonly apply: () => Promise<ManagedLabelPublicationResult<void>>
  readonly rollback: () => Promise<ManagedLabelPublicationResult<void>>
  readonly markCommitted: () => Promise<ManagedLabelPublicationResult<void>>
}

export type RecoverManagedLabelPublicationInput = {
  readonly activeRoot: string
  readonly operationDirectory: string
  readonly receipt: ManagedLabelReceipt
  readonly decision: "pending" | "committed"
  readonly beforeStep?: ManagedLabelObserver
}

export async function publicationBoundary<T>(
  operationPath: () => string,
  action: () => Promise<T>,
): Promise<ManagedLabelPublicationResult<T>> {
  try {
    return { ok: true, value: await action() }
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return {
      ok: false,
      error: { kind: "publication_blocked", operationPath: operationPath(), reason: error.message },
    }
  }
}
