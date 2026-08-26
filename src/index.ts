export type {
  ExpiryDecision,
  ExpiryReplacementStatus,
  ExpiryStatus,
  ExpiryWindow,
} from "./expiry-policy.ts"
export {
  classifyExpiry,
  EXPIRY_REPLACEMENT_STATUS,
  EXPIRY_STATUS,
} from "./expiry-policy.ts"
export type {
  HistoryNumber,
  InventoryRow,
  InventoryTableError,
  InventoryTableResult,
  Origin,
  ProductCategory,
  ProductName,
} from "./inventory-table.ts"
export { parseInventoryTable } from "./inventory-table.ts"
export type {
  LabelFile,
  LabelFileNameResult,
  LabelFolderError,
  LabelFolderResult,
  ParsedLabelFileName,
} from "./label-inventory.ts"
export { parseLabelFileName, scanLabelFolder } from "./label-inventory.ts"
export type {
  LabelMatch,
  LabelMatchError,
  LabelMatchResult,
  MatchedInventoryRow,
} from "./label-matching.ts"
export { matchLabelsToInventory } from "./label-matching.ts"
export type { LabelPatch, LabelPatchValues } from "./label-patch.ts"
export type { LabelDatePolicy } from "./label-processing-policy.ts"
export {
  calculateDateOnlyExpiry,
  isColdStorageLabelPath,
  LABEL_DATE_POLICY,
} from "./label-processing-policy.ts"
export type {
  LafxCopyEditResult,
  LafxDateValues,
  LafxEditableValues,
  LafxEditField,
  LafxEditSpan,
} from "./lafx-copy-editor.ts"
export { editLafxCopy, editLafxDates } from "./lafx-copy-editor.ts"
export type {
  LafxInspectionErrorReason,
  LafxInspectionResult,
} from "./lafx-inspection.ts"
export { inspectLafx } from "./lafx-inspection.ts"
export type {
  MeatWatchBlockedReason,
  MeatWatchConnection,
  MeatWatchFetch,
  MeatWatchGateway,
  MeatWatchLookupError,
  MeatWatchLookupResult,
  SlaughterPeriod,
} from "./meatwatch-gateway.ts"
export {
  createBlockedMeatWatchGateway,
  createMeatWatchRestGateway,
} from "./meatwatch-gateway.ts"
export type {
  MeatWatchFallbackGatewayOptions,
  MtraceOpenApiGatewayOptions,
} from "./mtrace-gateway.ts"
export {
  createMeatWatchFallbackGateway,
  createMtraceOpenApiGateway,
} from "./mtrace-gateway.ts"
export type {
  LabelDataWorkbookError,
  LabelDataWorkbookResult,
  LabelWorkbookRecord,
  WriteLabelDataWorkbookInput,
} from "./output-workbook.ts"
export {
  LABEL_DATA_FILE_NAME,
  writeLabelDataWorkbook,
} from "./output-workbook.ts"
export type {
  PatchedLabelOutputError,
  PatchedLabelOutputResult,
  WritePatchedLabelDirectoryInput,
} from "./patched-label-output.ts"
export {
  INDIVIDUAL_PATCHED_LABEL_DIRECTORY_NAME,
  PATCHED_LABEL_DIRECTORY_NAME,
  PATCHED_LABEL_OUTPUT_KIND,
  writePatchedLabelDirectory,
} from "./patched-label-output.ts"
export type {
  DateOnlyLabel,
  ValidationFileFailure,
  ValidationNotice,
  ValidationSelection,
  ValidationSessionDependencies,
  ValidationSessionError,
  ValidationSessionInput,
  ValidationSessionResult,
} from "./validation-session.ts"
export { runValidationSession } from "./validation-session.ts"
export type {
  InventoryWorkbookError,
  InventoryWorkbookResult,
} from "./xlsx-reader.ts"
export { readInventoryWorkbook } from "./xlsx-reader.ts"
