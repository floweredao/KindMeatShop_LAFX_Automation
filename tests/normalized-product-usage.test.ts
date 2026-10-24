import { expect, test } from "bun:test"
import { parseLabelFileName } from "../src/label-inventory.ts"
import { normalizedProductName } from "../src/normalized-product-name.ts"

test("actual loin preparation labels strip bounded usage without requiring the 용 suffix", () => {
  expect(normalizedProductName("등심살(돈까스) 500g")).toBe("등심살")
  expect(normalizedProductName("등심살(돈가스) 500g")).toBe("등심살")
  expect(normalizedProductName("등심살(슬라이스) 500g")).toBe("등심살")
  expect(normalizedProductName("앞다리살(제육용) 500g")).toBe("앞다리살")
  expect(normalizedProductName("등갈비(바베큐용) 500g")).toBe("등갈비")
  expect(normalizedProductName("홍두깨살(육전용) 500g")).toBe("홍두깨살")
  expect(normalizedProductName("우둔(홍두깨살) 500g")).toBe("우둔(홍두깨살)")
  expect(normalizedProductName("통삼겹살500g(에어프라이용)(오스트리아)")).toBe(
    "통삼겹살(오스트리아)",
  )
})

test("leading gift set packaging name is ignored like weight and usage", () => {
  expect(normalizedProductName("선물세트 LA갈비(찜용) 2.7Kg")).toBe("la갈비")
  expect(normalizedProductName("선물세트 소찜갈비 2.7kg")).toBe("소찜갈비")
  expect(normalizedProductName("선물세트수입삼겹살500g")).toBe("선물세트수입삼겹살")
  expect(normalizedProductName("LA갈비 선물세트")).toBe("la갈비선물세트")
  expect(normalizedProductName("선물세트 2.7kg")).toBe("선물세트")
  const parsed = parseLabelFileName("선물세트 LA갈비(구이용) 2.7Kg.lafx")
  expect(parsed).toEqual({
    ok: true,
    value: {
      fileName: "선물세트 LA갈비(구이용) 2.7Kg.lafx",
      partName: "LA갈비",
      processing: "구이용",
      weight: "2.7kg",
    },
  })
})
