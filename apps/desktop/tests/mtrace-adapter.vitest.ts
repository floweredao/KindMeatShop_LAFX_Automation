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
        mtraceServiceKey: "issued-mtrace-key",
        openAtLogin: false,
        outputDirectory: "",
      },
      async (input) => {
        requestedUrls.push(String(input))
        return new Response(`
          <response><header><resultCode>00</resultCode></header><body><items><item>
            <pigNo>112345678901</pigNo><butcheryYmd>20250819</butcheryYmd>
          </item></items></body></response>
        `)
      },
    )

    const result = await gateway.lookupSlaughterPeriod(historyNumber)

    expect(result.ok).toBe(true)
    expect(requestedUrls).toHaveLength(1)
    const requested = new URL(requestedUrls[0] ?? "")
    expect(requested.origin + requested.pathname).toBe(
      "http://data.ekape.or.kr/openapi-data/service/user/animalTrace/traceNoSearch",
    )
    expect(requested.searchParams.get("serviceKey")).toBe("issued-mtrace-key")
    expect(requested.searchParams.get("optionNo")).toBe("3")
  })
})
