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

export type DesktopSnapshot = {
  readonly connection: DesktopConnection
  readonly settings: DesktopSettings
}

export type DesktopLabelListResult =
  | {
      readonly kind: "loaded"
      readonly labelFolder: string
      readonly relativePaths: readonly string[]
    }
  | { readonly kind: "unavailable"; readonly message: string }

export type DesktopSplitLabelFolderResult =
  | { readonly kind: "opened" }
  | { readonly kind: "unavailable"; readonly message: string }

export type DesktopValidationRequest =
  | {
      readonly excludedLabelPaths: readonly string[]
      readonly listedLabelFolder: string
      readonly listedLabelPaths: readonly string[]
      readonly mode: "bulk"
    }
  | { readonly labelPath: string; readonly mode: "individual" }

export type DesktopNotice = {
  readonly daysRemaining: number
  readonly historyNumber: string
  readonly maximumExpiry: string
  readonly message: string
  readonly partName: string
  readonly practicalExpiry: string
  readonly severity: "expired" | "warning"
}

export type DesktopDateOnlyLabel =
  | {
      readonly kind: "cold_storage"
      readonly partName: string
      readonly relativePath: string
    }
  | {
      readonly kind: "missing_history_number"
      readonly partName: string
      readonly relativePath: string
      readonly sourceRow: number
    }
  | {
      readonly kind: "not_in_inventory"
      readonly partName: string
      readonly relativePath: string
    }

export type DesktopFileFailure = {
  readonly reason:
    | "editable_fields_not_unique"
    | "history_lookup_failed"
    | "history_number_not_registered"
    | "invalid_history_number"
    | "invalid_source"
    | "maximum_expiry_too_close"
    | "post_edit_validation_failed"
    | "value_too_long"
  readonly relativePath: string
}

export type DesktopValidationResult =
  | {
      readonly dateOnlyLabels: readonly DesktopDateOnlyLabel[]
      readonly archivedCount: number
      readonly editedCount: number
      readonly failedFiles: readonly DesktopFileFailure[]
      readonly kind: "completed"
      readonly modifiedFiles: readonly string[]
      readonly outputPath: string | null
      readonly replacementList: readonly DesktopNotice[]
    }
  | {
      readonly kind: "blocked"
      readonly message: string
      readonly reason: string
    }

export type KindMeatDesktopApi = {
  readonly chooseArchiveDirectory: () => Promise<string | null>
  readonly chooseExcludedLabels: () => Promise<readonly string[]>
  readonly chooseIndividualLabel: () => Promise<string | null>
  readonly chooseInventoryWorkbook: () => Promise<string | null>
  readonly chooseLabelFolder: () => Promise<string | null>
  readonly chooseOutputDirectory: () => Promise<string | null>
  readonly getSnapshot: () => Promise<DesktopSnapshot>
  readonly getConnection: (meatWatchSystemId: string) => Promise<DesktopConnection>
  readonly listLabelFiles: () => Promise<DesktopLabelListResult>
  readonly openSplitLabelFolders: () => Promise<DesktopSplitLabelFolderResult>
  readonly runValidation: (request: DesktopValidationRequest) => Promise<DesktopValidationResult>
  readonly saveSettings: (settings: DesktopSettings) => Promise<DesktopSnapshot>
}
