import path from "node:path"
import type { Page } from "@playwright/test"
import { readActions, writeJson } from "./provenance-workflow-evidence.ts"

class QaProductDefectError extends Error {
  override readonly name = "QaProductDefectError"
}

type CorrectionDefectInput = {
  readonly actionLogFile: string
  readonly alertText: string | null
  readonly evidenceDirectory: string
  readonly page: Page
}

export async function failCorrection(input: CorrectionDefectInput): Promise<never> {
  const actions = await readActions(input.actionLogFile)
  const latestRun = actions.findLast((action) => action.event === "run-result")
  const reason = String(Reflect.get(latestRun?.detail ?? {}, "reason") ?? "unknown")
  const screenshot = `product-defect-c001-${reason}.png`
  await input.page.screenshot({ path: path.join(input.evidenceDirectory, screenshot) })
  await writeJson(path.join(input.evidenceDirectory, "report.json"), {
    action: latestRun,
    expected: "A correction after the first publication completes without a prompt",
    message: input.alertText,
    productDefect:
      reason === "invalid_history_correction"
        ? "trusted staged individual path is rejected by the recursive original-root correction guard"
        : reason === "individual_label_not_in_folder"
          ? "stagedValidationRequest selects path.win32 for POSIX absolute paths and emits backslashes that cannot match the POSIX staged scan"
          : `correction workflow blocked with ${reason}`,
    screenshot,
    sourceTrace:
      reason === "individual_label_not_in_folder"
        ? [
            "apps/desktop/electron/provenance-validation-desktop.ts:113-123 path API selection",
            "src/validation-plan.ts individual absolute-path equality",
          ]
        : [
            "apps/desktop/electron/validation-adapter.ts:runDesktopValidation correction guard",
            "apps/desktop/electron/validation-adapter.ts:stagedValidationRequest recursive run",
          ],
    status: "FAIL",
  })
  throw new QaProductDefectError(`C001 correction blocked by ${reason} after publication`)
}
