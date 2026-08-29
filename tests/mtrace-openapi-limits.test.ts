import { describe, expect, test } from "bun:test"
import { factory, historyNumber, xmlSlaughter } from "./mtrace-test-support.ts"

describe("Mtrace OpenAPI transport and parser limits", () => {
  test("MTRACE-API-009 forbids redirects and cancels non-OK response bodies", async () => {
    let capturedInit: RequestInit | undefined
    const connected = factory()({
      fetcher: async (_input, init) => {
        capturedInit = init
        return new Response(xmlSlaughter("pigNo", "112345678901", "20250819"))
      },
      serviceKey: "approved-key",
    })
    let rejectedBodyCancelled = false
    const rejected = factory()({
      fetcher: async () =>
        new Response(
          new ReadableStream({
            cancel: () => {
              rejectedBodyCancelled = true
            },
          }),
          { status: 500 },
        ),
      serviceKey: "approved-key",
    })

    expect(await connected.lookupSlaughterPeriod(historyNumber("112345678901"))).toMatchObject({
      ok: true,
    })
    expect(capturedInit).toMatchObject({
      headers: { Accept: "application/xml" },
      redirect: "error",
    })
    expect(await rejected.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "network_failure" },
    })
    expect(rejectedBodyCancelled).toBe(true)
  })

  test("MTRACE-API-010 rejects entities, nested items, and a 101-member lot", async () => {
    const excessiveMembers = Array.from(
      { length: 101 },
      (_, index) =>
        `<item><lotNo>L01709271277007</lotNo><cattleNo>0${String(index).padStart(11, "0")}</cattleNo></item>`,
    ).join("")
    const responses = [
      new Response(`<!ENTITY injected "x"><response><resultCode>00</resultCode></response>`),
      new Response(`
        <response><resultCode>00</resultCode><items>
          <item><item><pigNo>112345678901</pigNo></item></item>
        </items></response>
      `),
      new Response(
        `<response><resultCode>00</resultCode><items>${excessiveMembers}</items></response>`,
      ),
    ]
    const gateway = factory()({
      fetcher: async () => responses.shift() ?? new Response(null, { status: 500 }),
      serviceKey: "approved-key",
    })

    expect(await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
    expect(await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
    expect(await gateway.lookupSlaughterPeriod(historyNumber("L01709271277007"))).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
  })

  test("MTRACE-API-011 stops lot member requests when the shared budget expires", async () => {
    const originalNow = Date.now
    let now = 1_000
    let calls = 0
    Date.now = () => now
    try {
      const gateway = factory()({
        fetcher: async () => {
          calls += 1
          now = 51_001
          return new Response(`
            <response><resultCode>00</resultCode><items>
              <item><lotNo>L01709271277007</lotNo><cattleNo>002075264204</cattleNo></item>
            </items></response>
          `)
        },
        serviceKey: "approved-key",
      })

      expect(await gateway.lookupSlaughterPeriod(historyNumber("L01709271277007"))).toEqual({
        ok: false,
        error: { kind: "timeout" },
      })
      expect(calls).toBe(1)
    } finally {
      Date.now = originalNow
    }
  })
})
