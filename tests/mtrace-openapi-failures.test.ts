import { describe, expect, test } from "bun:test"
import { factory, historyNumber, xmlSlaughter } from "./mtrace-test-support.ts"

describe("Mtrace OpenAPI failure handling", () => {
  test("MTRACE-API-003 blocks absent and oversized keys without making a request", async () => {
    let calls = 0
    const fetcher = async () => {
      calls += 1
      return new Response()
    }
    const absent = factory()({ fetcher, serviceKey: " " })
    const oversized = factory()({ fetcher, serviceKey: "k".repeat(101) })
    const suppliedOversized = factory()({ fetcher, serviceKey: "k".repeat(301) })

    expect(await absent.checkConnection()).toEqual({
      kind: "blocked",
      reason: "unconfigured",
    })
    expect(await absent.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "unavailable", reason: "unconfigured" },
    })
    expect(await oversized.checkConnection()).toEqual({
      kind: "blocked",
      reason: "contract_unverified",
    })
    expect(await suppliedOversized.checkConnection()).toEqual({
      kind: "blocked",
      reason: "contract_unverified",
    })
    expect(calls).toBe(0)
  })

  test("MTRACE-API-005 rejects identity, date, XML, and lot-member ambiguity", async () => {
    const responses = [
      new Response(xmlSlaughter("pigNo", "199999999999", "20250819")),
      new Response(xmlSlaughter("pigNo", "112345678901", "20250230")),
      new Response(xmlSlaughter("pigNo", "002075264204", "20170920")),
      new Response(`<!DOCTYPE response><response><resultCode>00</resultCode></response>`),
      new Response(`
        <response><resultCode>00</resultCode><items>
          <item>
            <lotNo>L01709271277007</lotNo>
            <cattleNo>002075264204</cattleNo>
            <pigNo>112345678901</pigNo>
          </item>
        </items></response>
      `),
      new Response(`
        <response><resultCode>00</resultCode><items>
          <item><lotNo>L01709271277007</lotNo><cattleNo>002075264204</cattleNo></item>
          <item><lotNo>L01709271277007</lotNo><cattleNo>002075264204</cattleNo></item>
        </items></response>
      `),
    ]
    const gateway = factory()({
      fetcher: async () => responses.shift() ?? new Response(null, { status: 500 }),
      serviceKey: "approved-key",
    })

    for (const value of ["112345678901", "112345678901", "002075264204", "112345678901"]) {
      expect(await gateway.lookupSlaughterPeriod(historyNumber(value))).toEqual({
        ok: false,
        error: { kind: "malformed_response" },
      })
    }
    for (const value of ["L01709271277007", "L01709271277007"]) {
      expect(await gateway.lookupSlaughterPeriod(historyNumber(value))).toEqual({
        ok: false,
        error: { kind: "malformed_response" },
      })
    }
  })

  test("MTRACE-API-006 distinguishes unknown, unsupported, and oversized responses", async () => {
    let declaredBodyCancelled = false
    const unknown = factory()({
      fetcher: async () =>
        new Response("<response><resultCode>03</resultCode><totalCount>0</totalCount></response>"),
      serviceKey: "approved-key",
    })
    const unsupported = factory()({
      fetcher: async () => new Response(),
      serviceKey: "approved-key",
    })
    const oversized = factory()({
      fetcher: async () =>
        new Response("x".repeat(1024 * 1024 + 1), {
          headers: { "Content-Type": "application/xml" },
        }),
      serviceKey: "approved-key",
    })
    const declaredOversized = factory()({
      fetcher: async () =>
        new Response(
          new ReadableStream({
            cancel: () => {
              declaredBodyCancelled = true
            },
          }),
          { headers: { "Content-Length": String(1024 * 1024 + 1) } },
        ),
      serviceKey: "approved-key",
    })

    expect(await unknown.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "unknown_record" },
    })
    expect(await unsupported.lookupSlaughterPeriod(historyNumber("212345678901"))).toEqual({
      ok: false,
      error: { kind: "unsupported_domestic_record" },
    })
    expect(await oversized.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
    expect(await declaredOversized.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
    expect(declaredBodyCancelled).toBe(true)
  })

  test("MTRACE-API-007 cancels rejected bodies and preserves transport failures", async () => {
    let rejectedBodyCancelled = false
    const rejected = factory()({
      fetcher: async () =>
        new Response(
          new ReadableStream({
            cancel: () => {
              rejectedBodyCancelled = true
            },
          }),
          { status: 403 },
        ),
      serviceKey: "approved-key",
    })
    const networkFailure = factory()({
      fetcher: async () => {
        throw new TypeError("offline")
      },
      serviceKey: "approved-key",
    })
    const timeout = factory()({
      fetcher: async () => {
        throw new DOMException("timed out", "TimeoutError")
      },
      serviceKey: "approved-key",
    })

    expect(await rejected.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "unavailable", reason: "approval_pending" },
    })
    expect(rejectedBodyCancelled).toBe(true)
    expect(await networkFailure.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "network_failure" },
    })
    expect(await timeout.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "timeout" },
    })
  })

  test("MTRACE-API-008 recognizes the standard data portal credential envelope", async () => {
    const gateway = factory()({
      fetcher: async () =>
        new Response(`
          <OpenAPI_ServiceResponse><cmmMsgHeader>
            <errMsg>SERVICE ERROR</errMsg>
            <returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg>
          </cmmMsgHeader></OpenAPI_ServiceResponse>
        `),
      serviceKey: "rejected-key",
    })

    expect(await gateway.checkConnection()).toEqual({
      kind: "blocked",
      reason: "approval_pending",
    })
  })

  test("MTRACE-API-012 treats a successful empty result as an unknown record", async () => {
    const gateway = factory()({
      fetcher: async () =>
        new Response("<response><resultCode>00</resultCode><totalCount>0</totalCount></response>"),
      serviceKey: "approved-key",
    })

    expect(await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "unknown_record" },
    })
  })

  test("MTRACE-API-015 rejects identity-free slaughter with the wrong record type", async () => {
    const gateway = factory()({
      fetcher: async () =>
        new Response(`
          <response>
            <header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header>
            <body><items><item>
              <butcheryYmd>20150313</butcheryYmd>
              <infoType>3</infoType>
              <traceNoType>PIG|PIG_NO</traceNoType>
            </item></items></body>
          </response>
        `),
      serviceKey: "approved-key",
    })

    expect(await gateway.lookupSlaughterPeriod(historyNumber("002075264204"))).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
  })
})
