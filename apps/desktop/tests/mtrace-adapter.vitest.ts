import { describe, expect, it } from "vitest"
import { parseInventoryTable } from "../../../src/inventory-table.ts"
import { createDesktopMeatWatchGateway } from "../electron/validation-adapter.ts"

describe("desktop Mtrace gateway", () => {
  it("MW-DESKTOP-002 routes a domestic history through the configured Mtrace fallback", async () => {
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
    const gateway = createDesktopMeatWatchGateway(
      {
        archiveDirectory: "",
        inventoryWorkbook: "",
        labelFolder: "",
        meatWatchSystemId: "shop2000",
        mtraceServiceKey: "decoded-service-key",
        openAtLogin: false,
        outputDirectory: "",
      },
      async (input) => {
        requestedUrls.push(String(input))
        return new Response(
          "<response><header><resultCode>00</resultCode></header><body><items><item><pigNo>112345678901</pigNo><butcheryYmd>20250819</butcheryYmd></item></items></body></response>",
        )
      },
    )

    const result = await gateway.lookupSlaughterPeriod(historyNumber)

    expect(result.ok).toBe(true)
    expect(requestedUrls).toHaveLength(1)
    expect(requestedUrls[0]).toContain("/animalTrace/traceNoSearch?")
  })
})
