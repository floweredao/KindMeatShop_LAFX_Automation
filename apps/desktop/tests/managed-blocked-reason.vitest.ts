import { describe, expect, it } from "vitest"
import { ManagedLabelError, managedBlocked } from "../electron/managed-label-backup-capture.ts"

describe("managedBlocked", () => {
  it("names the stop reason next to the preserved path", () => {
    const known = managedBlocked(new ManagedLabelError("source_changed", "C:\\labels"))
    expect(known.reason).toBe("source_changed")
    expect(known.message).toContain("XLSX")
    expect(known.message).toContain("C:\\labels")
    const unknown = managedBlocked(new ManagedLabelError("some_new_reason", "C:\\labels"))
    expect(unknown.message).toContain("some_new_reason")
  })
})
