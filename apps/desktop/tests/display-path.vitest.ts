import { describe, expect, test } from "vitest"
import { formatDisplayPath } from "../src/display-path.ts"

describe("formatDisplayPath", () => {
  test("hides the Windows drive and user profile while localizing known folders", () => {
    expect(formatDisplayPath("C:\\Users\\operator\\Desktop\\친절정육점\\소고기")).toBe(
      "바탕 화면 › 친절정육점 › 소고기",
    )
    expect(formatDisplayPath("C:\\Users\\operator\\Documents\\재고\\오늘.xlsx")).toBe(
      "문서 › 재고 › 오늘.xlsx",
    )
    expect(formatDisplayPath("C:\\Users\\operator\\Downloads\\라벨.lafx")).toBe(
      "다운로드 › 라벨.lafx",
    )
  })

  test("shows at most three meaningful segments for other absolute paths", () => {
    expect(formatDisplayPath("C:\\KindMeat\\Labels\\돼지고기\\항정살500g.lafx")).toBe(
      "Labels › 돼지고기 › 항정살500g.lafx",
    )
    expect(formatDisplayPath("")).toBe("")
  })
})
