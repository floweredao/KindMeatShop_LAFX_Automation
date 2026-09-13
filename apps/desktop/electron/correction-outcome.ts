import { join } from "node:path"
import { readRegularFileWithinLimit } from "../../../src/bounded-file-read.ts"
import { maximumLabelFileBytes } from "../../../src/label-inventory.ts"
import { locateLafxHistoryNumber } from "../../../src/lafx-editable-fields.ts"
import type {
  DesktopCompletedValidationResult,
  DesktopCorrectionOutcome,
  DesktopHistoryCorrection,
} from "./contracts.ts"

/**
 * A correction only counts as applied when the requested number is what the published copy
 * carries. The selection policy itself stays in core; this reads the committed bytes back.
 */
export async function verifyCorrectionOutcome(
  result: Pick<DesktopCompletedValidationResult, "modifiedFiles" | "outputPath">,
  correction: DesktopHistoryCorrection,
): Promise<DesktopCorrectionOutcome> {
  const notPublished: DesktopCorrectionOutcome = {
    appliedHistoryNumber: null,
    relativePath: correction.relativePath,
    requestedHistoryNumber: correction.historyNumber,
    status: "not_published",
  }
  if (result.outputPath === null || !result.modifiedFiles.includes(correction.relativePath)) {
    return notPublished
  }
  const published = await readRegularFileWithinLimit(
    join(result.outputPath, ...correction.relativePath.split("/")),
    maximumLabelFileBytes,
  )
  if (!published.ok) return notPublished
  const located = locateLafxHistoryNumber(published.bytes)
  if (located === null) return notPublished
  const appliedHistoryNumber = String(located)
  return {
    appliedHistoryNumber,
    relativePath: correction.relativePath,
    requestedHistoryNumber: correction.historyNumber,
    status: appliedHistoryNumber === correction.historyNumber ? "applied" : "not_applied",
  }
}
