// @vitest-environment node

import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "vitest"
import { scanLabelFolder } from "../../../src/label-inventory.ts"
import { labelSpecies } from "../../../src/label-species.ts"
import { productMappingLabelKey } from "../../../src/product-mapping.ts"
import { makeEditableLafxWithProductTextFixture } from "../../../tests/lafx-test-fixture.ts"
import { observeLabel } from "../electron/provenance-validation-observations.ts"

test("corrected species keeps the existing fallback ledger identity for the same label", async () => {
  // Given
  const root = await mkdtemp(join(tmpdir(), "kindmeat-species-identity-"))
  const directory = join(root, "돼지고기")
  await mkdir(directory)
  const bytes = makeEditableLafxWithProductTextFixture("제품명:한우 갈비살", "002123456789")
  await writeFile(join(directory, "한우 갈비살500g.lafx"), bytes)
  try {
    const scanned = await scanLabelFolder(root)
    if (!scanned.ok) throw new Error("Synthetic scan failed")
    const label = scanned.labels[0]
    if (label === undefined) throw new Error("Missing synthetic label")

    // When
    const observation = observeLabel({
      label,
      originalBytes: bytes,
      selectedBytes: bytes,
      xlsx: { kind: "none" },
    })

    // Then: matching uses cattle, but old ledger rows still identify this immutable label.
    expect(labelSpecies(label)).toBe("beef")
    expect(observation.productMappingKey).toBe(
      `label:${productMappingLabelKey({ partName: label.partName, species: "pork" })}`,
    )
  } finally {
    await rm(root, { recursive: true })
  }
})
