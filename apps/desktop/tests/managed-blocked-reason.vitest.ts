import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  ManagedLabelError,
  managedBlocked,
  managedScan,
} from "../electron/managed-label-backup-capture.ts"

describe("managedBlocked", () => {
  it("names the stop reason next to the preserved path", () => {
    const known = managedBlocked(new ManagedLabelError("source_changed", "C:\\labels"))
    expect(known.reason).toBe("source_changed")
    expect(known.message).toContain("XLSX")
    expect(known.message).toContain("C:\\labels")
    const unknown = managedBlocked(new ManagedLabelError("some_new_reason", "C:\\labels"))
    expect(unknown.message).toContain("some_new_reason")
  })

  it.each([
    "legacy_original_changed",
    "legacy_current_changed",
    "legacy_baseline_missing",
    "managed_root_overlaps_labels",
    "no_label_files",
    "invalid_label_filename",
    "too_many_label_files",
  ])("explains %s in plain words", (reason) => {
    expect(managedBlocked(new ManagedLabelError(reason, "C:\\labels")).message).not.toContain(
      "알 수 없는 원인",
    )
  })

  it("names the offending file of a folder scan", async () => {
    const root = await mkdtemp(join(tmpdir(), "kindmeat-scan-"))
    try {
      await writeFile(join(root, "().lafx"), "x")
      const error = await managedScan(root).catch((caught: unknown) => caught)
      expect(error).toMatchObject({
        reason: "invalid_label_filename",
        evidencePath: join(root, "().lafx"),
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
