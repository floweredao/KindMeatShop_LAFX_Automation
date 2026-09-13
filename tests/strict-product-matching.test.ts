import { describe, expect, test } from "bun:test"
import { parseInventoryTable } from "../src/inventory-table.ts"
import { type LabelFile, parseLabelFileName } from "../src/label-inventory.ts"
import { matchLabelsToInventory } from "../src/label-matching.ts"
import type { ProductMappingBinding } from "../src/product-mapping.ts"
import { readStandardLabelData } from "../src/validation-data.ts"
import { createSessionFixture, removeSessionFixture } from "./session-test-support.ts"

function label(fileName: string, relativePath = fileName): LabelFile {
  const parsed = parseLabelFileName(fileName)
  if (!parsed.ok) throw new Error("invalid fixture filename")
  return {
    ...parsed.value,
    absolutePath: `/labels/${relativePath}`,
    relativePath,
    sha256: "a".repeat(64),
    size: 1,
  }
}
function rows(values: readonly (readonly (string | null)[])[]) {
  const parsed = parseInventoryTable([["품목", "상품명", "원산지", "이력번호"], ...values])
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error))
  return parsed.rows
}
const pork = ["수입 돼지고기", "수입 삼겹살", "독일", "915047900063"] as const
function matched(
  labels: readonly LabelFile[],
  inventory = rows([pork]),
  bindings: readonly ProductMappingBinding[] = [],
  workspaceId = "workspace-a",
) {
  const result = matchLabelsToInventory(labels, inventory, bindings, workspaceId)
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result
}
function link(
  item: LabelFile,
  target = { category: pork[0], productName: pork[1], origin: pork[2] },
): ProductMappingBinding {
  return {
    mode: "explicit_product_link",
    workspaceId: "workspace-a",
    label: { partName: item.partName, relativePath: item.relativePath, species: "unknown" },
    target,
  }
}

describe("strict product resolution", () => {
  test("workbook loading forwards the active workspace without widening explicit links", async () => {
    const item = label("통삼겹살500g.lafx")
    const fixture = await createSessionFixture([pork], [])
    try {
      const allowed = await readStandardLabelData(
        fixture.inventoryWorkbook,
        [item],
        [link(item)],
        "workspace-a",
      )
      const denied = await readStandardLabelData(
        fixture.inventoryWorkbook,
        [item],
        [link(item)],
        "workspace-b",
      )
      if (!allowed.ok || !denied.ok) throw new Error("Workbook fixture failed")
      expect(allowed.matching.matches).toHaveLength(1)
      expect(denied.matching.matches).toEqual([])
      expect(denied.matching.mappingRequired).toHaveLength(1)
    } finally {
      await removeSessionFixture(fixture)
    }
  })
  test("bounded weights and usage normalize on both sides", () => {
    const result = matched(
      [label("수입 삼겹살 500g(구이용).lafx"), label("수입삼겹살(수육용)1kg.lafx")],
      rows([[pork[0], "수입 삼겹살 (구이용) 1kg", pork[2], pork[3]]]),
    )
    expect(result.matches).toHaveLength(2)
    expect(result.mappingRequired).toEqual([])
  })
  test("parenthesized identity qualifiers survive filename parsing", () => {
    expect(label("통삼겹살500g(에어프라이용)(오스트리아).lafx").partName).toBe(
      "통삼겹살(오스트리아)",
    )
    expect(matched([label("수입삼겹살(프리미엄)500g.lafx")]).matches).toEqual([])
    expect(matched([label("수입삼겹살500gold.lafx")]).matches).toEqual([])
  })
  test("unmatched labels get every compatible searchable product and no embedded fallback", () => {
    const item = label("꽃삼겹살500g.lafx", "돼지고기/꽃삼겹살500g.lafx")
    const result = matched(
      [item],
      rows([
        pork,
        ["수입 돼지고기", "항정살", "칠레", "912009700435"],
        ["수입 소고기", "갈비살", "미국", "803003009023"],
      ]),
    )
    expect(result.matches).toEqual([])
    expect(result.fallbackLabels).toEqual([])
    expect(result.mappingRequired[0]).toMatchObject({
      reason: "no_exact_match",
      normalizedName: "꽃삼겹살",
      relativePath: item.relativePath,
    })
    expect(result.mappingRequired[0]?.candidates.map((candidate) => candidate.productName)).toEqual(
      ["수입 삼겹살", "항정살"],
    )
    expect(result.mappingRequired[0]?.candidateDetails[0]?.historyNumbers).toEqual([pork[3]])
  })
  test("no alias strips imported prefix or product distinctions", () => {
    for (const fileName of [
      "삼겹살500g.lafx",
      "통삼겹살500g.lafx",
      "선물세트수입삼겹살500g.lafx",
    ]) {
      const result = matched([label(fileName)])
      expect(result.matches).toEqual([])
      expect(result.mappingRequired).toHaveLength(1)
      expect(result.fallbackLabels).toEqual([])
    }
  })
  test("explicit product links are workspace and relative-label scoped and history independent", () => {
    const item = label("통삼겹살500g.lafx")
    const binding = link(item)
    expect(matched([item], rows([pork]), [binding]).matches).toHaveLength(1)
    expect(matched([item], rows([pork]), [binding], "workspace-b").matches).toEqual([])
    expect(
      matched([label(item.fileName, `other/${item.fileName}`)], rows([pork]), [binding]).matches,
    ).toEqual([])
    const updated = rows([[pork[0], pork[1], pork[2], "915047900099"]])
    expect(String(matched([item], updated, [binding]).matches[0]?.inventory.historyNumber)).toBe(
      "915047900099",
    )
  })
  test("legacy broad links never authorize unequal names", () => {
    const item = label("통삼겹살500g.lafx")
    const legacy = {
      label: { partName: item.partName, species: "unknown" as const },
      target: link(item).target,
    }
    expect(matched([item], rows([pork]), [legacy]).mappingRequired).toHaveLength(1)
  })
  test("known origin, domestic status and species cannot be bypassed by a manual link", () => {
    for (const item of [
      label("통삼겹살(오스트리아)500g.lafx"),
      label("한돈삼겹살500g.lafx"),
      { ...label("통삼겹살500g.lafx"), contentSpecies: "beef" as const },
    ]) {
      const result = matched([item], rows([pork]), [link(item)])
      expect(result.matches).toEqual([])
      expect(result.mappingRequired[0]?.candidates).toEqual([])
    }
    const domesticBeef = label("한우사태400g.lafx")
    const imported = rows([["수입 소고기", "사태", "호주", "801085300203"]])
    expect(matched([domesticBeef], imported).mappingRequired[0]?.candidates).toEqual([])
  })
  test("stale explicit target never silently switches to a lone exact candidate", () => {
    const item = label("수입삼겹살500g.lafx")
    const binding = link(item)
    const result = matched([item], rows([[pork[0], pork[1], "스페인", pork[3]]]), [binding])
    expect(result.matches).toEqual([])
    expect(result.mappingRequired[0]?.reason).toBe("binding_unavailable")
  })
  test("same product same history collapses, distinct histories survive independently of row order", () => {
    const item = label("수입삼겹살500g.lafx")
    const second = [pork[0], "수입삼겹살 500g", pork[2], "915047900099"] as const
    for (const inventory of [rows([pork, pork, second]), rows([second, pork, pork])]) {
      const result = matched([item], inventory)
      expect(result.mappingRequired).toEqual([])
      expect(result.matches.map((match) => String(match.inventory.historyNumber)).sort()).toEqual([
        pork[3],
        second[3],
      ])
    }
  })
  test("different origins remain different products until explicitly selected", () => {
    const item = label("수입삼겹살500g.lafx")
    const inventory = rows([pork, [pork[0], pork[1], "스페인", "915047900099"]])
    expect(matched([item], inventory).mappingRequired[0]?.candidates).toHaveLength(2)
    expect(matched([item], inventory, [link(item)]).matches).toHaveLength(1)
  })
})
