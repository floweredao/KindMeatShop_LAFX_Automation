import { describe, expect, test } from "bun:test"
import { parseInventoryTable } from "../src/inventory-table.ts"
import type {
  MeatWatchBlockedReason,
  MeatWatchConnection,
  MeatWatchFetch,
} from "../src/meatwatch-gateway.ts"
import {
  createBlockedMeatWatchGateway,
  createMeatWatchRestGateway,
} from "../src/meatwatch-gateway.ts"

function historyNumber(value = "912009700435") {
  const result = parseInventoryTable([
    ["품목", "상품명", "원산지", "이력번호"],
    ["수입 돼지고기", "항정살", "칠레산", value],
  ])
  if (!result.ok) {
    throw new Error(JSON.stringify(result.error))
  }
  const row = result.rows[0]
  if (row?.historyNumber === null || row?.historyNumber === undefined) {
    throw new Error("Expected a history number")
  }
  return row.historyNumber
}

describe("createBlockedMeatWatchGateway", () => {
  const reasons: readonly MeatWatchBlockedReason[] = [
    "unconfigured",
    "approval_pending",
    "contract_unverified",
  ]

  for (const reason of reasons) {
    test(`meatwatch_${reason}_blocks_connection_and_lookup`, async () => {
      // Given
      const gateway = createBlockedMeatWatchGateway(reason)
      const number = historyNumber()

      // When
      const connection = await gateway.checkConnection()
      const lookup = await gateway.lookupSlaughterPeriod(number)

      // Then
      expect(connection).toEqual({ kind: "blocked", reason })
      expect(lookup).toEqual({
        ok: false,
        error: { kind: "unavailable", reason },
      })
    })
  }
})

describe("createMeatWatchRestGateway", () => {
  test("MW-REST-001 uses the official HTTPS lookup and parses the slaughter period", async () => {
    // Given
    let requestedUrl = ""
    let redirectMode: RequestInit["redirect"]
    const gateway = createMeatWatchRestGateway({
      fetcher: async (input, init) => {
        requestedUrl = String(input)
        redirectMode = init?.redirect
        return Response.json({
          butchfromDt: "2025-02-14",
          butchtoDt: "20250220",
          distbIdntfcNo: "912009700435",
          returnCode: "0",
          returnMsg: "정상 처리되었습니다.",
        })
      },
      systemId: "shop2000",
    })

    // When
    const result = await gateway.lookupSlaughterPeriod(historyNumber())

    // Then
    expect(requestedUrl).toBe(
      "https://www.meatwatch.go.kr/rest/selectDistbHistInfoWsrvDetail/shop2000/912009700435/list.do",
    )
    expect(redirectMode).toBe("error")
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.slaughterPeriod.startDate.toString()).toBe("2025-02-14")
      expect(result.slaughterPeriod.endDate?.toString()).toBe("2025-02-20")
    }
  })

  test("MW-REST-002 validates the configured system ID with the published sample record", async () => {
    // Given
    const requestedUrls: string[] = []
    const gateway = createMeatWatchRestGateway({
      fetcher: async (input) => {
        requestedUrls.push(String(input))
        return Response.json({
          butchfromDt: "2013-11-27",
          butchtoDt: "2013-12-10",
          distbIdntfcNo: "803003009023",
          returnCode: "0",
          returnMsg: "정상 처리되었습니다.",
        })
      },
      systemId: "shop2000",
    })

    // When
    const connection = await gateway.checkConnection()

    // Then
    expect(connection).toEqual({ kind: "connected" })
    expect(requestedUrls).toEqual([
      "https://www.meatwatch.go.kr/rest/selectDistbHistInfoWsrvDetail/shop2000/803003009023/list.do",
    ])
  })

  test("MW-REST-003 blocks absent or invalid system IDs without making a request", async () => {
    // Given
    let calls = 0
    const fetcher: MeatWatchFetch = async () => {
      calls += 1
      return new Response()
    }
    const absent = createMeatWatchRestGateway({ fetcher, systemId: " " })
    const invalid = createMeatWatchRestGateway({
      fetcher,
      systemId: "this-system-id-is-too-long",
    })

    // When / Then
    expect(await absent.checkConnection()).toEqual({ kind: "blocked", reason: "unconfigured" })
    expect(await invalid.checkConnection()).toEqual({
      kind: "blocked",
      reason: "contract_unverified",
    })
    expect(calls).toBe(0)
  })

  test("MW-REST-004 rejects unknown records and mismatched or malformed official responses", async () => {
    // Given
    const responses = [
      Response.json({ returnCode: "-102", returnMsg: "유통식별번호가 존재하지 않습니다." }),
      Response.json({
        butchfromDt: "2025-02-14",
        distbIdntfcNo: "different-number",
        returnCode: "0",
      }),
      Response.json({
        butchfromDt: "2025-02-30",
        distbIdntfcNo: "912009700435",
        returnCode: "0",
      }),
    ]
    const gateway = createMeatWatchRestGateway({
      fetcher: async () => responses.shift() ?? new Response(null, { status: 500 }),
      systemId: "shop2000",
    })

    // When / Then
    expect(await gateway.lookupSlaughterPeriod(historyNumber())).toEqual({
      ok: false,
      error: { kind: "unknown_record" },
    })
    expect(await gateway.lookupSlaughterPeriod(historyNumber())).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
    expect(await gateway.lookupSlaughterPeriod(historyNumber())).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
  })

  test("domestic_trace_numbers_never_reach_the_import_only_meatwatch_endpoint", async () => {
    let calls = 0
    const gateway = createMeatWatchRestGateway({
      fetcher: async () => {
        calls += 1
        return Response.json({ returnCode: "-401" })
      },
      systemId: "shop2000",
    })

    for (const value of ["012345678901", "112345678901", "L012345678901", "LOT112345678901"]) {
      expect(await gateway.lookupSlaughterPeriod(historyNumber(value))).toEqual({
        ok: false,
        error: { kind: "unsupported_domestic_record" },
      })
    }
    expect(calls).toBe(0)
  })

  test("MW-REST-005 distinguishes timeout, network, and rejected system-ID failures", async () => {
    // Given
    let cancelledErrorBodies = 0
    const failures: unknown[] = [
      new DOMException("timed out", "AbortError"),
      new DOMException("timed out", "TimeoutError"),
      new TypeError("network down"),
    ]
    const rejectedResponses = [404, 500].map(
      (status) =>
        new Response(
          new ReadableStream({
            cancel: () => {
              cancelledErrorBodies += 1
            },
          }),
          { status },
        ),
    )
    const gateway = createMeatWatchRestGateway({
      fetcher: async () => {
        const failure = failures.shift()
        if (failure !== undefined) {
          throw failure
        }
        return rejectedResponses.shift() ?? new Response(null, { status: 500 })
      },
      systemId: "shop2000",
    })

    // When / Then
    expect(await gateway.lookupSlaughterPeriod(historyNumber())).toEqual({
      ok: false,
      error: { kind: "timeout" },
    })
    expect(await gateway.lookupSlaughterPeriod(historyNumber())).toEqual({
      ok: false,
      error: { kind: "timeout" },
    })
    expect(await gateway.lookupSlaughterPeriod(historyNumber())).toEqual({
      ok: false,
      error: { kind: "network_failure" },
    })
    expect(await gateway.lookupSlaughterPeriod(historyNumber())).toEqual({
      ok: false,
      error: { kind: "unavailable", reason: "approval_pending" },
    })
    expect(await gateway.lookupSlaughterPeriod(historyNumber())).toEqual({
      ok: false,
      error: { kind: "network_failure" },
    })
    expect(cancelledErrorBodies).toBe(2)
  })

  test("MW-REST-006 preserves preflight failure reasons", async () => {
    const failures: readonly [MeatWatchFetch, MeatWatchConnection][] = [
      [
        async () => {
          throw new DOMException("timed out", "TimeoutError")
        },
        { kind: "blocked", reason: "timeout" },
      ],
      [
        async () => {
          throw new TypeError("network down")
        },
        { kind: "blocked", reason: "network_failure" },
      ],
      [
        async () => new Response("{", { headers: { "Content-Type": "application/json" } }),
        { kind: "blocked", reason: "malformed_response" },
      ],
    ]

    for (const [fetcher, expected] of failures) {
      expect(
        await createMeatWatchRestGateway({ fetcher, systemId: "shop2000" }).checkConnection(),
      ).toEqual(expected)
    }
  })

  test("MW-REST-007 rejects_response_body_above_the_network_budget", async () => {
    const gateway = createMeatWatchRestGateway({
      fetcher: async () =>
        new Response("x".repeat(1024 * 1024 + 1), {
          headers: { "Content-Type": "application/json" },
        }),
      systemId: "shop2000",
    })

    expect(await gateway.lookupSlaughterPeriod(historyNumber())).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
  })
})
