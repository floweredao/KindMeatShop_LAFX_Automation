import type { LabelFolderError } from "./label-inventory.ts"
import type { SourceSnapshot } from "./source-integrity.ts"

export const OVERLAY_SOURCE = {
  current: "current",
  original: "original",
} as const

export type OverlaySource = (typeof OVERLAY_SOURCE)[keyof typeof OVERLAY_SOURCE]

export type OverlaySourceRoot = {
  readonly rootIdentity: string
  readonly rootPath: string
}

export type RootIdentityResolver = (rootPath: string) => Promise<string>

export type OverlayReadCandidate = {
  readonly relativePath: string
  readonly source: OverlaySource
}

export type OverlayReadHook = (candidate: OverlayReadCandidate) => Promise<void>

export type CreateLabelSourceOverlayInput = {
  readonly allowCurrentInsideOutputRoot?: boolean
  readonly beforeRead?: OverlayReadHook
  readonly beforeWrite?: OverlayReadHook
  readonly current?: OverlaySourceRoot
  /**
   * `authoritative`: the current root is the live label folder. Files only it has are staged
   * without an original, and originals it no longer has are omitted instead of resurrected.
   */
  readonly currentMembership?: "authoritative"
  readonly original: OverlaySourceRoot
  readonly outputRootPaths: readonly string[]
  readonly resolveRootIdentity: RootIdentityResolver
  readonly stagingParentPath: string
}

export type OverlayFileSelection = {
  readonly currentSha256: string | null
  readonly originalSha256: string | null
  readonly relativePath: string
  readonly selectedSha256: string
  readonly selectedSize: number
  readonly selectedSource: OverlaySource
}

export type OverlayManifest = {
  readonly files: readonly OverlayFileSelection[]
  readonly omittedOriginalPaths: readonly string[]
  readonly rootIdentities: {
    readonly current: string | null
    readonly original: string
  }
  readonly sourceSnapshots: {
    readonly current: SourceSnapshot | null
    readonly original: SourceSnapshot
  }
}

export type LabelSourceOverlay = {
  readonly cleanup: () => Promise<void>
  readonly manifest: OverlayManifest
  readonly resolveRootIdentity: RootIdentityResolver
  readonly sources: {
    readonly current: OverlaySourceRoot | null
    readonly original: OverlaySourceRoot
  }
  readonly stagingRootPath: string
}

export type LabelSourceOverlayError =
  | { readonly kind: "invalid_path" }
  | { readonly kind: "unsafe_staging_parent" }
  | { readonly kind: "unsafe_output_root" }
  | { readonly kind: "root_identity_mismatch"; readonly source: OverlaySource }
  | {
      readonly cause: LabelFolderError
      readonly kind: "source_scan_failed"
      readonly source: OverlaySource
    }
  | { readonly kind: "current_only_file"; readonly relativePath: string }
  | {
      readonly kind: "unsafe_source_path"
      readonly relativePath: string
      readonly source: OverlaySource
    }
  | {
      readonly kind: "source_changed"
      readonly relativePath: string
      readonly source: OverlaySource
    }
  | { readonly kind: "overlay_too_large" }
  | { readonly kind: "staging_failed" }

export type LabelSourceOverlayResult =
  | { readonly ok: true; readonly overlay: LabelSourceOverlay }
  | { readonly error: LabelSourceOverlayError; readonly ok: false }

export type OverlayVerificationError =
  | { readonly kind: "root_identity_mismatch"; readonly source: OverlaySource }
  | { readonly kind: "source_changed"; readonly source: OverlaySource }

export type OverlayVerificationResult =
  | { readonly ok: true }
  | { readonly error: OverlayVerificationError; readonly ok: false }
