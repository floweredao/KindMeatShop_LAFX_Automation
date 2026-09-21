import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseInventoryTable } from "../src/inventory-table.ts"
import { scanLabelFolder } from "../src/label-inventory.ts"
import { matchLabelsToInventory } from "../src/label-matching.ts"
import { readLabelOrigin } from "../src/label-origin.ts"
import { makeEditableLafxWithProductTextFixture } from "./lafx-test-fixture.ts"

test("printed origin headings include the combined product-type heading without interpreting seller text", () => {
  expect(
    readLabelOrigin(
      Buffer.from(
        makeEditableLafxWithProductTextFixture(
          "제품명:목살\r\n원산지및 제품의 유형: 국내산 / 포장육\r\n제조판매원:미국정육점",
          "112345678901",
        ),
      ),
    ),
  ).toBe("국내산")
  expect(
    readLabelOrigin(
      Buffer.from(
        makeEditableLafxWithProductTextFixture("제품명:삼겹살\r\n원산지: 포르투갈", "915047900063"),
      ),
    ),
  ).toBe("포르투갈")
  expect(
    readLabelOrigin(
      Buffer.from(
        makeEditableLafxWithProductTextFixture(
          "제품명:삼겹살\r\n제조판매원:국내산정육점",
          "915047900063",
        ),
      ),
    ),
  ).toBeNull()
})

test("scanner preserves species precedence and printed domestic origin blocks imported exact names and manual links", async () => {
  const root = await mkdtemp(join(tmpdir(), "kindmeat-origin-"))
  try {
    await writeFile(
      join(root, "목살500g.lafx"),
      makeEditableLafxWithProductTextFixture(
        "제품명:돼지 목살\r\n원산지및 제품의 유형: 국내산 / 정육",
        "112345678901",
      ),
    )
    const scanned = await scanLabelFolder(root)
    if (!scanned.ok) throw new Error(JSON.stringify(scanned.error))
    const label = scanned.labels[0]
    if (label === undefined) throw new Error("missing label")
    expect(label.contentOrigin).toBe("국내산")
    expect(label.contentSpecies).toBe("pork")
    const inventory = parseInventoryTable([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "목살", "칠레", "915047900063"],
    ])
    if (!inventory.ok) throw new Error(JSON.stringify(inventory.error))
    const binding = {
      mode: "explicit_product_link" as const,
      workspaceId: "a",
      label: {
        partName: label.partName,
        relativePath: label.relativePath,
        species: "pork" as const,
      },
      target: { category: "수입 돼지고기", productName: "목살", origin: "칠레" },
    }
    for (const bindings of [[], [binding]]) {
      const matching = matchLabelsToInventory([label], inventory.rows, bindings, "a")
      if (!matching.ok) throw new Error(JSON.stringify(matching.error))
      expect(matching.matches).toEqual([])
      if (bindings.length === 0) {
        expect(matching.mappingRequired).toEqual([])
        expect(matching.fallbackLabels).toHaveLength(1)
      } else {
        expect(matching.fallbackLabels).toEqual([])
        expect(matching.mappingRequired[0]?.reason).toBe("binding_unavailable")
        expect(matching.mappingRequired[0]?.candidates).toEqual([])
      }
    }
  } finally {
    await rm(root, { recursive: true })
  }
})

test("an unfamiliar printed country still contradicts a different workbook origin", async () => {
  const root = await mkdtemp(join(tmpdir(), "kindmeat-origin-"))
  try {
    await writeFile(
      join(root, "삼겹살500g.lafx"),
      makeEditableLafxWithProductTextFixture("제품명:삼겹살\r\n원산지: 포르투갈", "915047900063"),
    )
    const scanned = await scanLabelFolder(root)
    if (!scanned.ok) throw new Error(JSON.stringify(scanned.error))
    const inventory = parseInventoryTable([
      ["품목", "상품명", "원산지", "이력번호"],
      ["수입 돼지고기", "삼겹살", "스페인", "915047900063"],
      ["수입 돼지고기", "삼겹살", "포르투갈", "915047900099"],
    ])
    if (!inventory.ok) throw new Error(JSON.stringify(inventory.error))
    const matching = matchLabelsToInventory(scanned.labels, inventory.rows)
    if (!matching.ok) throw new Error(JSON.stringify(matching.error))
    expect(matching.matches).toHaveLength(1)
    expect(String(matching.matches[0]?.inventory.origin)).toBe("포르투갈")
  } finally {
    await rm(root, { recursive: true })
  }
})
