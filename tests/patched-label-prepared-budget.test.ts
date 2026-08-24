import { describe, expect, spyOn, test } from "bun:test"
import * as fsPromises from "node:fs/promises"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { scanLabelFolder } from "../src/label-inventory.ts"
import { writePatchedLabelDirectory } from "../src/patched-label-output.ts"
import * as preparation from "../src/patched-label-preparation.ts"
import { makeEditableLafxTestFixture } from "./lafx-test-fixture.ts"

describe("patched label prepared-byte budget", () => {
  test("aggregate_prepared_bytes_are_bounded_before_filesystem_writes", async () => {
    // Given
    const root = await mkdtemp(join(tmpdir(), "kindmeat-prepared-budget-"))
    const sourceRootPath = join(root, "source")
    const outputDirectory = join(root, "output")
    await mkdir(sourceRootPath)
    for (let index = 0; index < 5; index += 1) {
      const directory = join(sourceRootPath, `set-${index}`)
      await mkdir(directory)
      await fsPromises.writeFile(join(directory, "항정살500g.lafx"), makeEditableLafxTestFixture())
    }
    const sourceInventory = await scanLabelFolder(sourceRootPath)
    if (!sourceInventory.ok) {
      throw new Error(JSON.stringify(sourceInventory.error))
    }
    const sharedLargeBuffer = Buffer.alloc(64 * 1024 * 1024)
    const prepareSpy = spyOn(preparation, "preparePatchedLabels").mockResolvedValue({
      failedFiles: [],
      labels: Array.from({ length: 5 }, (_, index) => ({
        byteAudit: {
          candidateSha256: "candidate",
          entityNames: [],
          gaps: [],
          jpegSha256: [],
          patches: [],
          sourceSha256: "source",
          verdict: "PASS" as const,
        },
        bytes: sharedLargeBuffer,
        relativePath: `label-${index}.lafx`,
      })),
      ok: true,
    })
    const writeFileSpy = spyOn(fsPromises, "writeFile").mockResolvedValue()

    try {
      // When
      const result = await writePatchedLabelDirectory({
        labels: sourceInventory.labels,
        outputDirectory,
        patches: [],
        sessionId: "prepared-budget",
        sourceSnapshot: { labels: sourceInventory.labels },
        sourceRootPath,
      })

      // Then
      expect(result.ok).toBe(false)
      if (result.ok) {
        throw new Error("Expected prepared label byte budget failure")
      }
      expect(String(result.error.kind)).toBe("prepared_size_exceeded")
      expect(writeFileSpy).not.toHaveBeenCalled()
    } finally {
      writeFileSpy.mockRestore()
      prepareSpy.mockRestore()
      await rm(root, { force: true, recursive: true })
    }
  })
})
