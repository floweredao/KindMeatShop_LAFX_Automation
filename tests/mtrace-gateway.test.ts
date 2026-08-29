import { describe, expect, test } from "bun:test"
import { parseInventoryTable } from "../src/inventory-table.ts"
import type {
  MeatWatchFetch,
  MeatWatchGateway,
  MeatWatchLookupResult,
} from "../src/meatwatch-gateway.ts"
import * as gatewayModule from "../src/meatwatch-gateway.ts"

type MtraceGatewayFactory = (options: {
  readonly fetcher?: MeatWatchFetch
  readonly serviceKey: string
}) => MeatWatchGateway

type HistoryProvider = "meatwatch_import" | "mtrace_domestic"

type RoutedGatewayFactory = (options: {
  readonly meatWatchImport: MeatWatchGateway
  readonly mtraceDomestic: MeatWatchGateway
}) => {
  readonly checkConnections: (providers: readonly HistoryProvider[]) => Promise<
    | { readonly ok: true }
    | {
        readonly failures: readonly {
          readonly provider: HistoryProvider
          readonly reason: string
        }[]
        readonly ok: false
      }
  >
  readonly lookupSlaughterPeriod: (
    history: ReturnType<typeof historyNumber>,
  ) => Promise<MeatWatchLookupResult>
}

function isMtraceGatewayFactory(value: unknown): value is MtraceGatewayFactory {
  return typeof value === "function"
}

function isRoutedGatewayFactory(value: unknown): value is RoutedGatewayFactory {
  return typeof value === "function"
}

function historyNumber(value: string) {
  const result = parseInventoryTable([
    ["품목", "상품명", "원산지", "이력번호"],
    ["국내산 돼지고기", "항정살", "국내산", value],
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

describe("Mtrace Open API gateway", () => {
  test("MTRACE-001 uses the documented slaughter lookup and parses its XML result", async () => {
    // Given
    const candidate: unknown = Reflect.get(gatewayModule, "createMtraceOpenApiGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return

    let requestedUrl = ""
    let redirectMode: RequestInit["redirect"]
    const gateway = candidate({
      fetcher: async (input, init) => {
        requestedUrl = String(input)
        redirectMode = init?.redirect
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
          <response>
            <header><resultCode>00</resultCode><resultMsg>OK</resultMsg></header>
            <body><items><item>
              <pigNo>112345678901</pigNo>
              <butcheryYmd>20250819</butcheryYmd>
            </item></items></body>
          </response>`,
          { headers: { "Content-Type": "application/xml" } },
        )
      },
      serviceKey: "decoded-service-key",
    })

    // When
    const result = await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))

    // Then
    const url = new URL(requestedUrl)
    expect(`${url.origin}${url.pathname}`).toBe(
      "http://data.ekape.or.kr/openapi-data/service/user/animalTrace/traceNoSearch",
    )
    expect(url.searchParams.get("optionNo")).toBe("3")
    expect(url.searchParams.get("serviceKey")).toBe("decoded-service-key")
    expect(url.searchParams.get("traceNo")).toBe("112345678901")
    expect(redirectMode).toBe("error")
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.slaughterPeriod).toEqual({
        endDate: null,
        startDate: result.slaughterPeriod.startDate,
      })
      expect(result.slaughterPeriod.startDate.toString()).toBe("2025-08-19")
    }
  })

  test("MTRACE-002 rejects mismatched identifiers and malformed dates", async () => {
    // Given
    const candidate: unknown = Reflect.get(gatewayModule, "createMtraceOpenApiGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return

    const responses = [
      "<response><header><resultCode>00</resultCode></header><body><items><item><pigNo>different</pigNo><butcheryYmd>20250819</butcheryYmd></item></items></body></response>",
      "<response><header><resultCode>00</resultCode></header><body><items><item><pigNo>112345678901</pigNo><butcheryYmd>20250230</butcheryYmd></item></items></body></response>",
    ]
    const gateway = candidate({
      fetcher: async () =>
        new Response(responses.shift(), { headers: { "Content-Type": "application/xml" } }),
      serviceKey: "decoded-service-key",
    })

    // When
    const mismatched = await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))
    const invalidDate = await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))

    // Then
    expect(mismatched).toEqual({ ok: false, error: { kind: "malformed_response" } })
    expect(invalidDate).toEqual({ ok: false, error: { kind: "malformed_response" } })
  })

  test("MTRACE-003 rejects_response_body_above_the_network_budget", async () => {
    const candidate: unknown = Reflect.get(gatewayModule, "createMtraceOpenApiGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return
    const gateway = candidate({
      fetcher: async () =>
        new Response("x".repeat(1024 * 1024 + 1), {
          headers: { "Content-Type": "application/xml" },
        }),
      serviceKey: "decoded-service-key",
    })

    expect(await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
  })

  test("MTRACE-004 authenticates_readiness_with_the_published_sample", async () => {
    const candidate: unknown = Reflect.get(gatewayModule, "createMtraceOpenApiGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return
    let requestedUrl = ""
    const connected = candidate({
      fetcher: async (input) => {
        requestedUrl = String(input)
        return new Response(
          "<response><header><resultCode>00</resultCode></header><body><items><item><lotNo>L01709271277007</lotNo><butcheryYmd>20170920</butcheryYmd></item></items></body></response>",
        )
      },
      serviceKey: "decoded-service-key",
    })
    const rejected = candidate({
      fetcher: async () =>
        new Response(
          "<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</errMsg></cmmMsgHeader></OpenAPI_ServiceResponse>",
        ),
      serviceKey: "invalid-service-key",
    })
    const unknown = candidate({
      fetcher: async () =>
        new Response(
          "<response><header><resultCode>03</resultCode></header><body><totalCount>0</totalCount></body></response>",
        ),
      serviceKey: "decoded-service-key",
    })

    expect(await connected.checkConnection()).toEqual({ kind: "connected" })
    expect(new URL(requestedUrl).searchParams.get("traceNo")).toBe("L01709271277007")
    expect(await rejected.checkConnection()).toEqual({
      kind: "blocked",
      reason: "malformed_response",
    })
    expect(await unknown.checkConnection()).toEqual({
      kind: "blocked",
      reason: "contract_unverified",
    })
  })

  test("provider_routing_sends_import_and_domestic_numbers_to_exactly_one_source", async () => {
    const candidate: unknown = Reflect.get(gatewayModule, "createRoutedHistoryGateway")
    expect(isRoutedGatewayFactory(candidate)).toBe(true)
    if (!isRoutedGatewayFactory(candidate)) return

    const calls: string[] = []
    const unknown: MeatWatchLookupResult = { ok: false, error: { kind: "unknown_record" } }
    const gateway = candidate({
      meatWatchImport: {
        checkConnection: async () => ({ kind: "connected" }),
        lookupSlaughterPeriod: async () => {
          calls.push("meatwatch")
          return unknown
        },
      },
      mtraceDomestic: {
        checkConnection: async () => ({ kind: "connected" }),
        lookupSlaughterPeriod: async () => {
          calls.push("mtrace")
          return unknown
        },
      },
    })

    await gateway.lookupSlaughterPeriod(historyNumber("912009700435"))
    expect(calls).toEqual(["meatwatch"])

    calls.length = 0
    await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))
    expect(calls).toEqual(["mtrace"])
  })

  test("provider_readiness_checks_only_required_sources_and_names_failures", async () => {
    const candidate: unknown = Reflect.get(gatewayModule, "createRoutedHistoryGateway")
    expect(isRoutedGatewayFactory(candidate)).toBe(true)
    if (!isRoutedGatewayFactory(candidate)) return

    const checks: string[] = []
    const gateway = candidate({
      meatWatchImport: {
        checkConnection: async () => {
          checks.push("meatwatch")
          return { kind: "connected" }
        },
        lookupSlaughterPeriod: async () => ({ ok: false, error: { kind: "unknown_record" } }),
      },
      mtraceDomestic: {
        checkConnection: async () => {
          checks.push("mtrace")
          return { kind: "blocked", reason: "unconfigured" }
        },
        lookupSlaughterPeriod: async () => ({ ok: false, error: { kind: "unknown_record" } }),
      },
    })

    expect(await gateway.checkConnections(["meatwatch_import"])).toEqual({ ok: true })
    expect(checks).toEqual(["meatwatch"])

    checks.length = 0
    expect(await gateway.checkConnections(["mtrace_domestic"])).toEqual({
      failures: [{ provider: "mtrace_domestic", reason: "unconfigured" }],
      ok: false,
    })
    expect(checks).toEqual(["mtrace"])

    checks.length = 0
    expect(await gateway.checkConnections(["meatwatch_import", "mtrace_domestic"])).toEqual({
      failures: [{ provider: "mtrace_domestic", reason: "unconfigured" }],
      ok: false,
    })
    expect(checks.toSorted()).toEqual(["meatwatch", "mtrace"].toSorted())
  })
})
