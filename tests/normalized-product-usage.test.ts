import { expect, test } from "bun:test"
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
