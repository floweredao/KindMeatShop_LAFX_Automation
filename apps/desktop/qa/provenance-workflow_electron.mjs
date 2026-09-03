import path from "node:path"
import {
  assertArtifactFiles,
  prepareEvidence,
  removeAppleDouble,
  writeJson,
} from "./provenance-workflow-evidence.ts"
import { runExceptionScenario } from "./provenance-workflow-exceptions.ts"
import { runHappyScenario } from "./provenance-workflow-happy.ts"

const evidenceRoot =
  process.argv[2] ?? "/Volumes/Samsung T7/omo/LAFX_Automation/artifacts/automatic-ledger-release"
const bridgePath = path.resolve(process.argv[3] ?? ".omo/qa/provenance-workflow-bridge.mjs")
const directories = await prepareEvidence(evidenceRoot)

try {
  const happy = await runHappyScenario(directories.happy, bridgePath)
  const exceptions = await runExceptionScenario(directories.exceptions, bridgePath)
  await assertArtifactFiles(directories.happy, [
    "action-log.json",
    "cleanup-receipt.json",
    "correction-entry.png",
    "correction-pending.png",
    "correction-completion.png",
    "report.json",
    "retained-summary.png",
    "zero-click-completion.png",
  ])
  await assertArtifactFiles(directories.exceptions, [
    "accessibility-overflow.json",
    "action-log.json",
    "blocked-provider-failure.png",
    "blocked-unsafe-rewrite.png",
    "blocked-unsafe-rewrite-mid.png",
    "blocked-unsafe-rewrite-narrow.png",
    "cleanup-receipt.json",
    "external-match-auto.png",
    "report.json",
    "review-narrow-bottom.png",
    "review-narrow-top.png",
    "review-wide-bottom.png",
    "review-wide-top.png",
  ])
  await writeJson(path.join(evidenceRoot, "desktop", "g004-report.json"), {
    exceptions,
    happy,
    status: "PASS",
  })
  await removeAppleDouble(path.join(evidenceRoot, "desktop"))
  console.log(`G004 real Electron QA PASS: ${path.join(evidenceRoot, "desktop")}`)
} catch (error) {
  await writeJson(path.join(evidenceRoot, "desktop", "g004-report.json"), {
    error: error instanceof Error ? error.stack : String(error),
    status: "FAIL",
  })
  await removeAppleDouble(path.join(evidenceRoot, "desktop"))
  throw error
}
