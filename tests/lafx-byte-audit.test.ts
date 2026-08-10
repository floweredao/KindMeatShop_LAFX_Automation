import { describe, expect, test } from "bun:test"
import { readLafxStringAt, readLafxStrings } from "../src/lafx-binary.ts"
import { auditLafxBytes } from "../src/lafx-byte-audit.ts"
import { makeLafxTestFixture } from "./lafx-test-fixture.ts"

describe("independent LAFX byte audit", () => {
  test("reports allowlisted geometry patches and untouched gap hashes", () => {
    const source = makeLafxTestFixture("항정살")
    const candidate = Buffer.from(source)
    const strings = readLafxStrings(candidate, 100)
    const name = strings?.find((record) => record.value === "text01")
    const content = name === undefined ? null : readLafxStringAt(candidate, name.endOffset)
    expect(content).not.toBeNull()
    if (content === null) return
    candidate.writeDoubleLE(16, content.endOffset + 9)

    const report = auditLafxBytes(source, candidate)

    expect(report.verdict).toBe("PASS")
    expect(report.patches.map((patch) => patch.field)).toEqual(["left"])
    expect(report.gaps.length).toBeGreaterThan(1)
  })

  test("rejects a changed byte outside editable spans", () => {
    const source = makeLafxTestFixture("항정살")
    const candidate = Buffer.from(source)
    candidate[319] = (candidate[319] ?? 0) ^ 1

    expect(() => auditLafxBytes(source, candidate)).toThrow("untouchedGapChanged")
  })
})
