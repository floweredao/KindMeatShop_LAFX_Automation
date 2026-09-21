import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import * as reviewDesktopModule from "../electron/provenance-validation-desktop.ts"

const acceptProvenanceReview = vi.hoisted(() => vi.fn())

vi.mock("../electron/provenance-validation.ts", async (importOriginal) => ({
  ...(await importOriginal()),
  acceptProvenanceReview,
}))

const firstToken = {
  candidateHistories: { current: "912009700435", xlsx: "915047900063" },
  currentContentSha256: "a".repeat(64),
  productMappingKey: "수입 돼지고기|수입삼겹살|독일",
  reason: "novel_external_conflict",
  relativePath: "돼지고기/수입삼겹살500g.lafx",
  workspaceId: "b".repeat(32),
} as const
const secondToken = {
  ...firstToken,
  currentContentSha256: "c".repeat(64),
  relativePath: "돼지고기/목살500g.lafx",
} as const
const thirdToken = {
  ...firstToken,
  currentContentSha256: "d".repeat(64),
  relativePath: "돼지고기/항정살500g.lafx",
} as const
const gateway = {
  checkConnections: vi.fn(),
  lookupSlaughterPeriod: vi.fn(),
}
const ledger = {
  identity: "ledger",
  getWorkspaceForOriginalRoot: vi.fn(() => ({
    id: "b".repeat(32),
    currentRoot: "C:\\KindMeat\\Current",
    originalRoot: settings.labelFolder,
    outputRoot: settings.outputDirectory,
  })),
}
const settings = {
  archiveDirectory: "C:\\KindMeat\\Archive",
  inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
  labelFolder: "C:\\KindMeat\\Labels",
  meatWatchSystemId: "shop2000",
  openAtLogin: false,
  outputDirectory: "C:\\KindMeat\\Output",
}
const input = {
  currentRoot: "C:\\KindMeat\\Current",
  historyGateway: gateway,
  ledger,
  mappingBindings: [],
  settings,
  stagingParentPath: "C:\\KindMeat\\AppData",
}
let temporaryRoot = ""

describe("desktop provenance review batch", () => {
  beforeEach(async () => {
    acceptProvenanceReview.mockReset()
    temporaryRoot = await mkdtemp(join(tmpdir(), "kindmeat-review-batch-"))
    settings.labelFolder = await realpath(temporaryRoot)
    settings.outputDirectory = join(settings.labelFolder, "output")
    settings.archiveDirectory = join(settings.labelFolder, "archive")
  })
  afterEach(async () => {
    await rm(temporaryRoot, { recursive: true, force: true })
  })

  test("accepts_every_visible_decision_in_input_order", async () => {
    // Given
    const exportName: string = "acceptDesktopHistoryReviews"
    const acceptReviews = Reflect.get(reviewDesktopModule, exportName)
    expect(typeof acceptReviews).toBe("function")
    if (typeof acceptReviews !== "function") return
    const decisions = [
      { choice: "current", token: firstToken },
      { choice: "xlsx", token: secondToken },
    ]
    acceptProvenanceReview.mockResolvedValue({ kind: "accepted" })

    // When
    const result = await acceptReviews(input, decisions)

    // Then
    expect(result).toEqual({
      acceptedRelativePaths: [firstToken.relativePath, secondToken.relativePath],
      kind: "accepted",
    })
    expect(acceptProvenanceReview).toHaveBeenCalledTimes(2)
    expect(acceptProvenanceReview.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      [firstToken, "current"],
      [secondToken, "xlsx"],
    ])
    const requests = acceptProvenanceReview.mock.calls.map((call) => call[0])
    expect(requests[0]).toMatchObject({
      ledger,
      roots: {
        currentRoot: input.currentRoot,
        originalRoot: settings.labelFolder,
        outputRoot: join(settings.outputDirectory, `workspace-${firstToken.workspaceId}`),
        stagingParentPath: input.stagingParentPath,
      },
      sources: {
        historyGateway: gateway,
        inventoryWorkbook: settings.inventoryWorkbook,
        mappingBindings: [],
      },
    })
    expect(requests[0].runId).not.toBe(requests[1].runId)
  })

  test("reports_partial_adoptions_and_stops_at_the_first_rejection", async () => {
    // Given
    const exportName: string = "acceptDesktopHistoryReviews"
    const acceptReviews = Reflect.get(reviewDesktopModule, exportName)
    expect(typeof acceptReviews).toBe("function")
    if (typeof acceptReviews !== "function") return
    acceptProvenanceReview
      .mockResolvedValueOnce({ kind: "accepted" })
      .mockResolvedValueOnce({ kind: "rejected", reason: "source_changed" })

    // When
    const result = await acceptReviews(input, [
      { choice: "current", token: firstToken },
      { choice: "xlsx", token: secondToken },
      { choice: "current", token: thirdToken },
    ])

    // Then
    expect(result).toEqual({
      acceptedRelativePaths: [firstToken.relativePath],
      failedRelativePath: secondToken.relativePath,
      kind: "rejected",
      reason: "source_changed",
    })
    expect(acceptProvenanceReview).toHaveBeenCalledTimes(2)
  })
})
