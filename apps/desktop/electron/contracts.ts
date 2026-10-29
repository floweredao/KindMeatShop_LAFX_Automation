import type { HistoryProviderFailure } from "../../../src/history-provider-routing.ts"
import type { ProvenanceReviewToken, ReviewChoice } from "./provenance-validation-contract.ts"

export type DesktopSettings = {
  readonly archiveDirectory: string
  readonly inventoryWorkbook: string
  readonly labelFolder: string
  readonly meatWatchSystemId: string
  readonly mtraceServiceKey?: string
  readonly openAtLogin: boolean
  readonly outputDirectory: string
}

export type DesktopConnection =
  | { readonly kind: "connected" }
  | { readonly kind: "checking" }
  | {
      readonly kind: "blocked"
      readonly reason:
        | "approval_pending"
        | "contract_unverified"
        | "malformed_response"
        | "network_failure"
        | "timeout"
        | "unconfigured"
    }

export type DesktopSourceConnectionRequest =
  | { readonly source: "meatwatch_import"; readonly systemId: string }
  | { readonly serviceKey: string; readonly source: "mtrace_domestic" }

export type DesktopSourceConnection =
  | {
      readonly kind: "ready"
      readonly source: "meatwatch_import" | "mtrace_domestic"
    }
  | {
      readonly kind: "unavailable"
      readonly reason:
        | "approval_pending"
        | "contract_unverified"
        | "malformed_response"
        | "network_failure"
        | "timeout"
        | "unconfigured"
      readonly source: "meatwatch_import" | "mtrace_domestic"
    }

export type DesktopSourceReadinessState =
  | DesktopSourceConnection
  | {
      readonly kind: "checking"
      readonly source: "meatwatch_import" | "mtrace_domestic"
    }
  | { readonly kind: "unchecked" }

export type DesktopTraceReadiness = {
  readonly meatwatchImport: DesktopSourceReadinessState
  readonly mtraceDomestic: DesktopSourceReadinessState
}

export type DesktopLabelSpecies = "beef" | "pork" | "unknown"

/** One persisted automatic-bulk exclusion, scoped to the workspace that registered it. */
export type DesktopExclusionEntry = {
  readonly registeredAt: string
  readonly relativePath: string
  readonly workspaceId: string
}

/**
 * An operator choice to keep processing a label that the 60-day rule would put into the exception
 * group. It holds only while the file still has the modification time recorded here.
 */
export type DesktopAutoExceptionRelease = {
  readonly modifiedAt: string
  readonly relativePath: string
  readonly releasedAt: string
  readonly workspaceId: string
}

export type DesktopLabelExceptionRequest = {
  /** keep_excluded renews a manual exception after the label was edited again. */
  readonly action: "keep_excluded" | "release_auto"
  readonly relativePath: string
}

/** 관리대장 product → labels, as the matching used by validation sees it now. */
export type DesktopLedgerLabelMap =
  | {
      readonly kind: "ready"
      readonly products: readonly {
        readonly identity: DesktopProductIdentity
        readonly relativePaths: readonly string[]
      }[]
      readonly unlinkedLabels: readonly {
        readonly relativePath: string
        readonly reason: "multiple_products" | "no_product"
      }[]
    }
  | { readonly kind: "unavailable"; readonly message: string }

export type DesktopOpenSourceFileRequest =
  | { readonly kind: "inventory" }
  | { readonly kind: "label"; readonly relativePath: string }

export type DesktopProductLinkLabel = {
  readonly partName: string
  readonly relativePath: string
  readonly species: DesktopLabelSpecies
}

/** An explicit operator-confirmed label → XLSX product identity link (never a row or number). */
export type DesktopProductLink = {
  readonly label: DesktopProductLinkLabel
  readonly linkedAt: string
  readonly target: DesktopProductIdentity
  readonly workspaceId: string
}

export type DesktopProductLinkRequest = {
  readonly label: DesktopProductLinkLabel
  readonly target: DesktopProductIdentity
}

export type DesktopProductIdentity = {
  readonly category: string
  readonly origin: string
  readonly productName: string
}

export type DesktopKnownWorkspace = {
  readonly labelFolder: string
  readonly lastSeenAt: string
  readonly workspaceId: string
}

export type DesktopWorkspaceSnapshot =
  | { readonly kind: "unavailable"; readonly message: string }
  | {
      readonly autoExceptionReleases?: readonly DesktopAutoExceptionRelease[]
      readonly enrolled: boolean
      readonly exclusions: readonly DesktopExclusionEntry[]
      readonly kind: "ready"
      readonly labelFolder: string
      readonly legacyMappings: readonly DesktopProductMappingBinding[]
      readonly migration: {
        readonly available: boolean
        readonly previousWorkspace: DesktopKnownWorkspace | null
      }
      readonly productLinks: readonly DesktopProductLink[]
      readonly workspaceId: string
    }

export type DesktopWorkspaceMigrationRequest = {
  readonly fromWorkspaceId: string
  /** Same files at a new path, or a revised template set that keeps compatible labels. */
  readonly mode: "relocation" | "template_revision"
}

export type DesktopWorkspaceMigrationResult =
  | {
      readonly kind: "migrated"
      readonly message: string
      readonly preservedRelativePaths: readonly string[]
      readonly workspaceId: string
    }
  | {
      readonly kind: "blocked"
      readonly message: string
      readonly reason: string
      readonly relativePaths?: readonly string[]
    }

export type DesktopOpenFolderResult =
  | { readonly kind: "opened"; readonly path: string }
  | { readonly kind: "unavailable"; readonly message: string }

export type DesktopLabelBackup = {
  readonly backupId: string
  readonly createdAt: string
  readonly reason: "validation" | "restore" | "migration"
  readonly relativePaths: readonly string[]
}

export type DesktopLabelBackupList =
  | {
      readonly authorityRevision: string
      readonly backups: readonly DesktopLabelBackup[]
      readonly kind: "ready"
    }
  | { readonly kind: "unavailable"; readonly message: string }

export type DesktopLabelRestoreRequest = {
  readonly backupId: string
  readonly expectedAuthorityRevision: string
  readonly scope:
    | { readonly kind: "folder" }
    | { readonly kind: "label"; readonly relativePath: string }
}

export type DesktopTemplateCandidate = {
  readonly kind: "changed" | "new"
  readonly relativePath: string
  readonly sha256: string
}

export type DesktopTemplateCandidateList =
  | {
      readonly candidates: readonly DesktopTemplateCandidate[]
      readonly kind: "ready"
      readonly lastRegistration: {
        readonly registeredAt: string
        readonly relativePaths: readonly string[]
      } | null
    }
  | { readonly kind: "unavailable"; readonly message: string }

export type DesktopTemplateRegistrationRequest = {
  readonly labels: readonly { readonly relativePath: string; readonly sha256: string }[]
}

export type DesktopTemplateRegistrationResult =
  | {
      readonly kind: "registered" | "undone"
      readonly message: string
      readonly relativePaths: readonly string[]
    }
  | { readonly kind: "blocked"; readonly message: string; readonly reason: string }

export type DesktopLabelRestoreResult =
  | {
      readonly kind: "restored"
      readonly message: string
      readonly restoredRelativePaths: readonly string[]
    }
  | { readonly kind: "blocked"; readonly message: string; readonly reason: string }

/** Verified outcome of one explicit history correction, read back from the published output. */
export type DesktopCorrectionOutcome = {
  readonly appliedHistoryNumber: string | null
  readonly relativePath: string
  readonly requestedHistoryNumber: string
  readonly status: "applied" | "not_applied" | "not_published"
}

export type DesktopSnapshot = {
  readonly completionHistory?: readonly DesktopCompletionHistoryEntry[]
  readonly connection: DesktopConnection
  readonly mappings?: readonly DesktopProductMappingBinding[]
  readonly settings: DesktopSettings
  readonly traceReadiness?: DesktopTraceReadiness
  readonly workspace?: DesktopWorkspaceSnapshot
}

export type DesktopLabelListResult =
  | {
      readonly kind: "loaded"
      readonly labelFolder: string
      /** Last modification time of each listed label (ISO), when main could read it. */
      readonly labels?: readonly {
        readonly modifiedAt: string
        readonly relativePath: string
      }[]
      readonly relativePaths: readonly string[]
    }
  | { readonly kind: "unavailable"; readonly message: string }

export type DesktopSplitLabelFolderResult =
  | { readonly kind: "opened" }
  | { readonly kind: "unavailable"; readonly message: string }

export type DesktopHistoryCorrection = {
  readonly historyNumber: string
  readonly relativePath: string
}

/**
 * One explicit tie/overlap resolution: the chosen history plus the exact candidate set and
 * product identity it was chosen from, so main can re-verify before honouring it.
 */
export type DesktopHistoryChoice = {
  readonly candidateHistoryNumbers: readonly string[]
  readonly historyNumber: string
  readonly productMappingKey: string
  readonly relativePath: string
}

export type DesktopHistoryChoicePrompt = {
  readonly candidateHistoryNumbers: readonly string[]
  readonly options: readonly {
    readonly historyNumber: string
    readonly slaughterEndDate: string | null
    readonly slaughterStartDate: string
  }[]
  readonly productMappingKey: string
  readonly relativePath: string
}

export type DesktopValidationRequest =
  | {
      readonly excludedLabelPaths: readonly string[]
      readonly historyChoices?: readonly DesktopHistoryChoice[]
      readonly historyCorrection?: DesktopHistoryCorrection
      readonly listedLabelFolder: string
      readonly listedLabelPaths: readonly string[]
      readonly mode: "bulk"
    }
  | {
      /** Explicit one-run confirmation for a label that is persisted as excluded. */
      readonly exclusionOverride?: boolean
      readonly historyChoices?: readonly DesktopHistoryChoice[]
      readonly historyCorrection?: DesktopHistoryCorrection
      readonly labelPath: string
      readonly mode: "individual"
    }

export type DesktopHistoryReviewDecision = {
  readonly choice: ReviewChoice
  readonly token: ProvenanceReviewToken
}

export type DesktopHistoryReviewResult =
  | { readonly acceptedRelativePaths: readonly string[]; readonly kind: "accepted" }
  | {
      readonly acceptedRelativePaths: readonly string[]
      readonly failedRelativePath: string
      readonly kind: "rejected"
      readonly reason: "source_changed" | "unknown_choice" | "validation_in_progress"
    }

export type DesktopNotice = {
  readonly daysRemaining: number
  readonly historyNumber: string
  readonly maximumExpiry: string
  readonly message: string
  readonly partName: string
  readonly practicalExpiry: string
  readonly severity: "expired" | "warning"
}

export type DesktopHistorySource = {
  readonly expiryRule?: {
    readonly note: "default_rule" | "template_rule_over_label"
    readonly periodEnd: "day_before" | "same_day"
  }
  readonly relativePath: string
  readonly replacedManualHistoryNumber?: string
  readonly source: "adoption" | "embedded" | "external" | "xlsx"
}

export type DesktopProductMappingBinding = {
  readonly label: {
    readonly partName: string
    readonly species: "beef" | "pork" | "unknown"
  }
  readonly target: {
    readonly category: string
    readonly origin: string
    readonly productName: string
  }
}

export type DesktopProductLinkCandidate = DesktopProductIdentity & {
  /** Current XLSX history for the product when core supplies it; never invented by the desktop. */
  readonly historyNumber?: string | null
}

/** A label that needs an explicit operator link before validation may continue. */
export type DesktopProductLinkPrompt = {
  readonly candidates: readonly DesktopProductLinkCandidate[]
  readonly normalizedName?: string
  readonly reason?: "no_exact_match" | "multiple_products" | "binding_unavailable"
  readonly candidateDetails?: readonly {
    readonly identity: DesktopProductIdentity
    readonly historyNumbers: readonly string[]
    readonly sourceRows?: readonly number[]
  }[]
  readonly partName: string
  readonly relativePath: string
  readonly species: DesktopLabelSpecies
}

export type DesktopFileFailure = {
  readonly historyNumber?: string
  readonly historySource?: DesktopHistorySource["source"]
  readonly provider?: "meatwatch_import" | "mtrace_domestic"
  readonly reason:
    | "ambiguous_slaughter_dates"
    | "editable_fields_not_unique"
    | "history_lookup_failed"
    | "history_number_not_registered"
    | "history_number_other_product"
    | "label_content_changed"
    | "label_deleted"
    | "label_history_scope_changed"
    | "label_not_registered"
    | "label_read_only"
    | "label_species_conflict"
    | "invalid_history_number"
    | "invalid_source"
    | "manufacturing_before_slaughter"
    | "maximum_expiry_too_close"
    | "post_edit_validation_failed"
    | "printed_duration_missing"
    | "printed_duration_malformed"
    | "printed_duration_conflict"
    | "value_too_long"
  readonly relativePath: string
}

export type DesktopLabelSafetyIssue = {
  readonly changeKind:
    | "content_outside_editable_fields"
    | "image_changed"
    | "protected_data_changed"
    | "structure_changed"
  readonly relativePath: string
}

export type DesktopCompletedValidationResult = {
  readonly archivedOutputs?: readonly {
    readonly fromPath: string
    readonly toPath: string
  }[]
  readonly archivedCount: number
  readonly archivedPath?: string | null
  readonly completionEntryId?: string
  readonly correction?: DesktopCorrectionOutcome
  readonly editedCount: number
  readonly readyFiles?: readonly string[]
  readonly splitFoldersAvailable?: boolean
  /** Labels the operator excluded for this run; absent on entries recorded before this field. */
  readonly excludedLabelPaths?: readonly string[]
  readonly failedFiles: readonly DesktopFileFailure[]
  readonly historySources: readonly DesktopHistorySource[]
  readonly historyPersistenceWarning?: string
  readonly kind: "completed"
  readonly modifiedFiles: readonly string[]
  readonly outputPath: string | null
  readonly replacementList: readonly DesktopNotice[]
}

export type DesktopCompletionHistoryEntry = {
  readonly archivedPath: string | null
  readonly completedAt: string
  readonly id: string
  readonly mode: "bulk" | "individual"
  readonly result: DesktopCompletedValidationResult
  readonly workspaceId?: string
}

export type DesktopHistoryReviewItem = {
  readonly candidateHistories: {
    readonly current: string | null
    readonly xlsx: string | null
  }
  readonly productMappingKey: string
  readonly reason: "adoption_scope_changed" | "novel_external_conflict" | "xlsx_mapping_changed"
  readonly relativePath: string
  readonly token: ProvenanceReviewToken
}

export type DesktopValidationResult =
  | DesktopCompletedValidationResult
  | {
      readonly items: readonly DesktopHistoryChoicePrompt[]
      readonly kind: "history_choice_required"
      readonly message: string
    }
  | {
      readonly items: readonly DesktopHistoryReviewItem[]
      readonly kind: "history_review_required"
      readonly message: string
      readonly reason: string
    }
  | {
      readonly kind: "mapping_required"
      readonly mappings: readonly DesktopProductLinkPrompt[]
    }
  | {
      readonly evidencePath?: string | null
      readonly failures?: readonly HistoryProviderFailure[]
      readonly issue?: DesktopLabelSafetyIssue
      readonly kind: "blocked"
      readonly message: string
      readonly reason: string
    }

export type DesktopValidationProgressStage = "preparing" | "checking" | "saving" | "recording"

export type DesktopValidationProgress = {
  readonly completed: number
  readonly stage: DesktopValidationProgressStage
  readonly total: number
}

export type KindMeatDesktopApi = {
  readonly acceptHistoryReviews?: (
    decisions: readonly DesktopHistoryReviewDecision[],
  ) => Promise<DesktopHistoryReviewResult>
  readonly clearCompletionHistory?: () => Promise<DesktopSnapshot>
  readonly checkSourceConnection?: (
    request: DesktopSourceConnectionRequest,
  ) => Promise<DesktopSourceConnection>
  readonly chooseArchiveDirectory: () => Promise<string | null>
  readonly chooseExcludedLabels: () => Promise<readonly string[]>
  readonly chooseIndividualLabel: () => Promise<string | null>
  readonly chooseInventoryWorkbook: () => Promise<string | null>
  readonly chooseLabelFolder: () => Promise<string | null>
  readonly chooseOutputDirectory: () => Promise<string | null>
  readonly getLedgerLabelMap?: () => Promise<DesktopLedgerLabelMap>
  readonly getProductLinkCandidates?: (relativePath: string) => Promise<DesktopProductLinkPrompt>
  readonly getSnapshot: () => Promise<DesktopSnapshot>
  readonly getConnection: (meatWatchSystemId: string) => Promise<DesktopConnection>
  readonly listLabelFiles: () => Promise<DesktopLabelListResult>
  readonly listLabelBackups?: () => Promise<DesktopLabelBackupList>
  readonly listTemplateCandidates?: () => Promise<DesktopTemplateCandidateList>
  readonly registerTemplateLabels?: (
    request: DesktopTemplateRegistrationRequest,
  ) => Promise<DesktopTemplateRegistrationResult>
  readonly undoTemplateRegistration?: () => Promise<DesktopTemplateRegistrationResult>
  readonly restoreLabelBackup?: (
    request: DesktopLabelRestoreRequest,
  ) => Promise<DesktopLabelRestoreResult>
  readonly migrateWorkspace?: (
    request: DesktopWorkspaceMigrationRequest,
  ) => Promise<DesktopWorkspaceMigrationResult>
  readonly openOutputFolder?: (entryId: string) => Promise<DesktopOpenFolderResult>
  readonly openSourceFile?: (
    request: DesktopOpenSourceFileRequest,
  ) => Promise<DesktopOpenFolderResult>
  readonly openSplitLabelFolders: (entryId?: string) => Promise<DesktopSplitLabelFolderResult>
  readonly removeLegacyMapping?: (
    label: DesktopProductMappingBinding["label"],
  ) => Promise<DesktopSnapshot>
  readonly removeProductLink?: (relativePath: string) => Promise<DesktopSnapshot>
  readonly onValidationProgress?: (
    listener: (progress: DesktopValidationProgress) => void,
  ) => () => void
  readonly runValidation: (request: DesktopValidationRequest) => Promise<DesktopValidationResult>
  readonly saveExcludedLabels?: (relativePaths: readonly string[]) => Promise<DesktopSnapshot>
  readonly saveLabelException?: (request: DesktopLabelExceptionRequest) => Promise<DesktopSnapshot>
  readonly saveProductLink?: (link: DesktopProductLinkRequest) => Promise<DesktopSnapshot>
  readonly saveProductMapping?: (binding: DesktopProductMappingBinding) => Promise<DesktopSnapshot>
  readonly saveSettings: (settings: DesktopSettings) => Promise<DesktopSnapshot>
}
