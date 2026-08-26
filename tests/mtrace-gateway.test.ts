import { describe, expect, test } from "bun:test"
import { Temporal } from "@js-temporal/polyfill"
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

type FallbackGatewayFactory = (options: {
  readonly meatWatch: MeatWatchGateway
  readonly mtrace: MeatWatchGateway
}) => MeatWatchGateway

function isMtraceGatewayFactory(value: unknown): value is MtraceGatewayFactory {
  return typeof value === "function"
}

function isFallbackGatewayFactory(value: unknown): value is FallbackGatewayFactory {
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
    const gateway = candidate({
      fetcher: async (input) => {
        requestedUrl = String(input)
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

  test("MTRACE-003 falls back only after MeatWatch has no applicable record", async () => {
    // Given
    const candidate: unknown = Reflect.get(gatewayModule, "createMeatWatchFallbackGateway")
    expect(isFallbackGatewayFactory(candidate)).toBe(true)
    if (!isFallbackGatewayFactory(candidate)) return

    const calls: string[] = []
    const successfulResult: MeatWatchLookupResult = {
      ok: true,
      slaughterPeriod: {
        endDate: null,
        startDate: Temporal.PlainDate.from("2025-08-19"),
      },
    }
    const meatWatch: MeatWatchGateway = {
      checkConnection: async () => ({ kind: "connected" }),
      lookupSlaughterPeriod: async () => {
        calls.push("meatwatch")
        return { ok: false, error: { kind: "unsupported_domestic_record" } }
      },
    }
    const mtrace: MeatWatchGateway = {
      checkConnection: async () => ({ kind: "connected" }),
      lookupSlaughterPeriod: async () => {
        calls.push("mtrace")
        return successfulResult
      },
    }
    const gateway = candidate({ meatWatch, mtrace })

    // When
    const result = await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))

    // Then
    expect(result).toBe(successfulResult)
    expect(calls).toEqual(["meatwatch", "mtrace"])
  })

  test("MTRACE-004 preserves a MeatWatch outage without calling Mtrace", async () => {
    // Given
    const candidate: unknown = Reflect.get(gatewayModule, "createMeatWatchFallbackGateway")
    expect(isFallbackGatewayFactory(candidate)).toBe(true)
    if (!isFallbackGatewayFactory(candidate)) return

    const calls: string[] = []
    const outage: MeatWatchLookupResult = {
      ok: false,
      error: { kind: "network_failure" },
    }
    const gateway = candidate({
      meatWatch: {
        checkConnection: async () => ({ kind: "connected" }),
        lookupSlaughterPeriod: async () => {
          calls.push("meatwatch")
          return outage
        },
      },
      mtrace: {
        checkConnection: async () => ({ kind: "connected" }),
        lookupSlaughterPeriod: async () => {
          calls.push("mtrace")
          return {
            ok: false,
            error: { kind: "unknown_record" },
          }
        },
      },
    })

    // When
    const result = await gateway.lookupSlaughterPeriod(historyNumber("912009700435"))

    // Then
    expect(result).toBe(outage)
    expect(calls).toEqual(["meatwatch"])
  })
})
