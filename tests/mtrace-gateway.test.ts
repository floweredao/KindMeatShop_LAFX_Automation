import { describe, expect, test } from "bun:test"
import { factory, historyNumber, xmlSlaughter } from "./mtrace-test-support.ts"

describe("Mtrace authenticated OpenAPI gateway", () => {
  test("MTRACE-API-001 sends the issued key to the fixed official slaughter endpoint", async () => {
    const requests: string[] = []
    const gateway = factory()({
      fetcher: async (input) => {
        requests.push(String(input))
        return new Response(xmlSlaughter("pigNo", "112345678901", "20250819"))
      },
      serviceKey: "issued-mtrace-api-key",
    })

    const result = await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))

    expect(requests).toHaveLength(1)
    const firstRequest = requests[0]
    if (firstRequest === undefined) throw new Error("Expected one Mtrace OpenAPI request")
    const requested = new URL(firstRequest)
    expect(requested.origin + requested.pathname).toBe(
      "http://data.ekape.or.kr/openapi-data/service/user/animalTrace/traceNoSearch",
    )
    expect(requested.searchParams.get("serviceKey")).toBe("issued-mtrace-api-key")
    expect(requested.searchParams.get("traceNo")).toBe("112345678901")
    expect(requested.searchParams.get("optionNo")).toBe("3")
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.slaughterPeriod.startDate.toString()).toBe("2025-08-19")
    }
  })

  test("MTRACE-API-002 expands lot members through option nine before slaughter lookups", async () => {
    const requests: string[] = []
    const gateway = factory()({
      fetcher: async (input) => {
        const requested = new URL(String(input))
        requests.push(requested.toString())
        const traceNo = requested.searchParams.get("traceNo")
        if (requested.searchParams.get("optionNo") === "9") {
          const members = [
            "002075264204",
            "002302364116",
            "002000000003",
            "002000000004",
            "002000000005",
          ]
          return new Response(`
            <response>
              <header><resultCode>00</resultCode></header>
              <body><items>
                ${members
                  .map(
                    (member) =>
                      `<item><lotNo>L01709271277007</lotNo><cattleNo>${member}</cattleNo></item>`,
                  )
                  .join("")}
              </items></body>
            </response>
          `)
        }
        const dates: Readonly<Record<string, string>> = {
          "002000000003": "20170915",
          "002000000004": "20170914",
          "002000000005": "20170901",
          "002075264204": "20170920",
          "002302364116": "20170909",
        }
        const date = dates[traceNo ?? ""] ?? ""
        return new Response(xmlSlaughter("cattleNo", traceNo ?? "", date))
      },
      serviceKey: "issued-mtrace-api-key",
    })

    const result = await gateway.lookupSlaughterPeriod(historyNumber("l01709271277007"))

    expect(requests.map((request) => new URL(request).searchParams.get("optionNo"))).toEqual([
      "9",
      "3",
      "3",
      "3",
      "3",
      "3",
    ])
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.slaughterPeriod.startDate.toString()).toBe("2017-09-01")
      expect(result.slaughterPeriod.endDate?.toString()).toBe("2017-09-20")
    }
  })

  test("MTRACE-API-004 verifies readiness from status when slaughter omits identity", async () => {
    const requests: string[] = []
    const connected = factory()({
      fetcher: async (input) => {
        requests.push(String(input))
        return new Response(`
          <response>
            <header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header>
            <body><items><item>
              <butcheryYmd>20170920</butcheryYmd>
              <infoType>3</infoType>
              <traceNoType>CATTLE|CATTLE_NO</traceNoType>
            </item></items></body>
          </response>
        `)
      },
      serviceKey: "approved-key",
    })
    const rejected = factory()({
      fetcher: async () =>
        new Response(`
          <response><header>
            <resultCode>99</resultCode><resultMsg>등록되지 않은 서비스키</resultMsg>
          </header></response>
        `),
      serviceKey: "rejected-key",
    })

    expect(await connected.checkConnection()).toEqual({ kind: "connected" })
    expect(new URL(requests[0] ?? "").searchParams.get("traceNo")).toBe("002075264204")
    expect(await rejected.checkConnection()).toEqual({
      kind: "blocked",
      reason: "approval_pending",
    })
  })

  test("MTRACE-API-013 accepts an encoded displayed key without double encoding", async () => {
    let requestedUrl = ""
    const gateway = factory()({
      fetcher: async (input) => {
        requestedUrl = String(input)
        return new Response(xmlSlaughter("pigNo", "112345678901", "20250819"))
      },
      serviceKey: "%2B".repeat(40),
    })

    expect(await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))).toMatchObject({
      ok: true,
    })
    expect(new URL(requestedUrl).searchParams.get("serviceKey")).toBe("+".repeat(40))
  })

  test("MTRACE-API-014 accepts official typed slaughter item without identity echo", async () => {
    const gateway = factory()({
      fetcher: async () =>
        new Response(`
          <response>
            <header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header>
            <body><items><item>
              <butcheryYmd>20150313</butcheryYmd>
              <infoType>3</infoType>
              <traceNoType>CATTLE|CATTLE_NO</traceNoType>
            </item></items></body>
          </response>
        `),
      serviceKey: "approved-key",
    })

    const result = await gateway.lookupSlaughterPeriod(historyNumber("002075264204"))

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.slaughterPeriod.startDate.toString()).toBe("2015-03-13")
    }
  })
})
