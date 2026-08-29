import { describe, expect, it } from "vitest"
import { parseInventoryTable } from "../../../src/inventory-table.ts"
import { createDesktopHistoryGateway } from "../electron/validation-adapter.ts"

describe("desktop Mtrace gateway", () => {
  it("MW-DESKTOP-002 routes a domestic history directly through Mtrace", async () => {
    const parsed = parseInventoryTable([
      ["품목", "상품명", "원산지", "이력번호"],
      ["국내산 돼지고기", "항정살", "국내산", "112345678901"],
    ])
    if (!parsed.ok || parsed.rows[0]?.historyNumber === null) {
      throw new Error("Expected a domestic history number fixture")
    }
    const historyNumber = parsed.rows[0]?.historyNumber
    if (historyNumber === undefined) {
      throw new Error("Expected a domestic history number fixture")
    }
    const requestedUrls: string[] = []
    const gateway = createDesktopHistoryGateway(
      {
        archiveDirectory: "",
        inventoryWorkbook: "",
        labelFolder: "",
        meatWatchSystemId: "shop2000",
        openAtLogin: false,
        outputDirectory: "",
      },
      async (input) => {
        requestedUrls.push(String(input))
        return requestedUrls.length === 1
          ? new Response('{"noType":"PIG_NO","type":"PIG"}')
          : new Response(`
              <input id="srchPigNo" value="112345678901">
              <table><caption>도축ㆍ등급정보</caption>
                <tr><th>도축일자</th><td><strong>2025-08-19</strong></td></tr>
              </table>
            `)
      },
    )

    const result = await gateway.lookupSlaughterPeriod(historyNumber)

    expect(result.ok).toBe(true)
    expect(requestedUrls).toEqual([
      "https://www.mtrace.go.kr/mtracesearch/mtraceSearchKr.do",
      "https://www.mtrace.go.kr/mtracesearch/pigNoSearch.do?processPlaceCd=&cattleNo=112345678901",
    ])
  })
})
