import { describe, expect, test } from "bun:test"
import { parseInventoryTable } from "../src/inventory-table.ts"
import type {
  MeatWatchFetch,
  MeatWatchGateway,
  MeatWatchLookupResult,
} from "../src/meatwatch-gateway.ts"
import * as gatewayModule from "../src/meatwatch-gateway.ts"

type MtraceGatewayFactory = (options: { readonly fetcher?: MeatWatchFetch }) => MeatWatchGateway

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

describe("Mtrace public gateway", () => {
  test("MTRACE-001 classifies a pig number and reads its public slaughter date", async () => {
    // Given
    const candidate: unknown = Reflect.get(gatewayModule, "createMtracePublicGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return

    const requests: { readonly init: RequestInit | undefined; readonly url: string }[] = []
    const gateway = candidate({
      fetcher: async (input, init) => {
        requests.push({ init, url: String(input) })
        return requests.length === 1
          ? new Response('{"noType":"PIG_NO","type":"PIG"}', {
              headers: { "Content-Type": "application/json" },
            })
          : new Response(`
              <input type="hidden" name="srchPigNo" id="srchPigNo" value="112345678901">
              <table>
                <caption>도축ㆍ등급정보</caption>
                <tr><th>도축일자</th><td><strong>2025-08-19</strong></td></tr>
              </table>
            `)
      },
    })

    // When
    const result = await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))

    // Then
    expect(requests.map((request) => request.url)).toEqual([
      "https://www.mtrace.go.kr/mtracesearch/mtraceSearchKr.do",
      "https://www.mtrace.go.kr/mtracesearch/pigNoSearch.do?processPlaceCd=&cattleNo=112345678901",
    ])
    expect(requests[0]?.init).toMatchObject({
      body: "searchNo=112345678901",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      },
      method: "POST",
      redirect: "error",
    })
    expect(requests[1]?.init).toMatchObject({
      headers: { Accept: "text/html" },
      redirect: "error",
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.slaughterPeriod.endDate).toBeNull()
      expect(result.slaughterPeriod.startDate.toString()).toBe("2025-08-19")
    }
  })

  test("MTRACE-002 parses cattle markup and rejects a mismatched result identity", async () => {
    // Given
    const candidate: unknown = Reflect.get(gatewayModule, "createMtracePublicGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return

    const responses = [
      new Response('{"noType":"CATTLE_NO","type":"CATTLE"}'),
      new Response(`
        <input type="hidden" name="srchCattleNo" id="srchCattleNo" value="002 1919 6812 6">
        <table>
          <caption>도축 및 가공정보</caption>
          <tr>
            <th scope="row">도축장</th><td>농협음성축산물공판장</td>
            <th scope="row">도축일자</th><td>2026-02-04</td>
          </tr>
        </table>
      `),
      new Response('{"noType":"CATTLE_NO","type":"CATTLE"}'),
      new Response(`
        <input type="hidden" name="srchCattleNo" id="srchCattleNo" value="002 0000 0000 0">
        <table>
          <caption>도축 및 가공정보</caption>
          <tr>
            <th scope="row">도축장</th><td>농협음성축산물공판장</td>
            <th scope="row">도축일자</th><td>2026-02-04</td>
          </tr>
        </table>
      `),
    ]
    const gateway = candidate({
      fetcher: async () => responses.shift() ?? new Response(null, { status: 500 }),
    })

    // When
    const valid = await gateway.lookupSlaughterPeriod(historyNumber("002191968126"))
    const mismatched = await gateway.lookupSlaughterPeriod(historyNumber("002191968126"))

    // Then
    expect(valid.ok).toBe(true)
    if (valid.ok) {
      expect(valid.slaughterPeriod.startDate.toString()).toBe("2026-02-04")
    }
    expect(mismatched).toEqual({ ok: false, error: { kind: "malformed_response" } })
  })

  test("MTRACE-003 expands every lot member and uses the earliest slaughter date", async () => {
    // Given
    const candidate: unknown = Reflect.get(gatewayModule, "createMtracePublicGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return

    const requestedUrls: string[] = []
    const gateway = candidate({
      fetcher: async (input) => {
        const url = String(input)
        requestedUrls.push(url)
        if (url.endsWith("/mtraceSearchKr.do")) {
          return new Response('{"noType":"LOT_NO","type":"CATTLE"}')
        }
        if (url.includes("/cattleLotNoSearch.do?")) {
          return new Response(`
            <span class="vol1">L01709271277007</span>
            <a href="/mtracesearch/cattleNoSearch.do?cattleNo=002075264204">002 0752 6420 4</a>
            <a href="/mtracesearch/cattleNoSearch.do?cattleNo=002302364116">002 3023 6411 6</a>
          `)
        }
        if (url.includes("002075264204")) {
          return new Response(`
            <input id="srchCattleNo" value="002 0752 6420 4">
            <table><caption>도축 및 가공정보</caption>
              <tr><th>도축일자</th><td>2017-09-20</td></tr>
            </table>
          `)
        }
        return new Response(`
          <input id="srchCattleNo" value="002 3023 6411 6">
          <table><caption>도축 및 가공정보</caption>
            <tr><th>도축일자</th><td>2017-09-09</td></tr>
          </table>
        `)
      },
    })

    // When
    const result = await gateway.lookupSlaughterPeriod(historyNumber("l01709271277007"))

    // Then
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.slaughterPeriod.startDate.toString()).toBe("2017-09-09")
    }
    expect(requestedUrls).toContain(
      "https://www.mtrace.go.kr/mtracesearch/cattleLotNoSearch.do?btsProgNo=0109008201&btsActionMethod=SELECT&lotNo=L01709271277007",
    )
  })

  test("MTRACE-004 expands pig lot JavaScript links and uses the earliest date", async () => {
    // Given
    const candidate: unknown = Reflect.get(gatewayModule, "createMtracePublicGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return

    const requestedUrls: string[] = []
    const gateway = candidate({
      fetcher: async (input) => {
        const url = String(input)
        requestedUrls.push(url)
        if (url.endsWith("/mtraceSearchKr.do")) {
          return new Response('{"noType":"LOT_NO","type":"PIG"}')
        }
        if (url.includes("/pigLotNoSearch.do?")) {
          return new Response(`
            <input id="srchLotNo" value="L19999999999999">
            <span class="vol1">L19999999999999</span>
            <a href="javascript:newopen('111111111111');">111111111111</a>
            <a href="javascript:newopen('122222222222');">122222222222</a>
          `)
        }
        const member = url.includes("111111111111") ? "111111111111" : "122222222222"
        const date = member === "111111111111" ? "2026-07-28" : "2026-07-27"
        return new Response(`
          <input id="srchPigNo" value="${member}">
          <table><caption>도축ㆍ등급정보</caption>
            <tr><th>도축일자</th><td><strong>${date}</strong></td></tr>
          </table>
        `)
      },
    })

    // When
    const result = await gateway.lookupSlaughterPeriod(historyNumber("l19999999999999"))

    // Then
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.slaughterPeriod.startDate.toString()).toBe("2026-07-27")
    }
    expect(requestedUrls).toContain(
      "https://www.mtrace.go.kr/mtracesearch/pigLotNoSearch.do?lotNo=L19999999999999",
    )
    expect(requestedUrls).toContain(
      "https://www.mtrace.go.kr/mtracesearch/pigNoSearch.do?processPlaceCd=&cattleNo=111111111111",
    )
    expect(requestedUrls).toContain(
      "https://www.mtrace.go.kr/mtracesearch/pigNoSearch.do?processPlaceCd=&cattleNo=122222222222",
    )
  })

  test("MTRACE-005 rejects an invalid date and an unsupported public classification", async () => {
    // Given
    const candidate: unknown = Reflect.get(gatewayModule, "createMtracePublicGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return

    const responses = [
      new Response('{"noType":"PIG_NO","type":"PIG"}'),
      new Response(`
        <input id="srchPigNo" value="112345678901">
        <table><caption>도축ㆍ등급정보</caption>
          <tr><th>도축일자</th><td><strong>2025-02-30</strong></td></tr>
        </table>
      `),
      new Response('{"noType":"HIST_NO","type":"FOWL"}'),
    ]
    const gateway = candidate({
      fetcher: async () => responses.shift() ?? new Response(null, { status: 500 }),
    })

    // When
    const invalidDate = await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))
    const unsupported = await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))

    // Then
    expect(invalidDate).toEqual({ ok: false, error: { kind: "malformed_response" } })
    expect(unsupported).toEqual({
      ok: false,
      error: { kind: "unsupported_domestic_record" },
    })
  })

  test("MTRACE-006 rejects spoof attributes and ambiguous or invalid lot contracts", async () => {
    const candidate: unknown = Reflect.get(gatewayModule, "createMtracePublicGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return

    const responses = [
      new Response('{"noType":"PIG_NO","type":"PIG"}'),
      new Response(`
        <input data-id="srchPigNo" data-value="112345678901">
        <table><caption>도축ㆍ등급정보</caption>
          <tr><th>도축일자</th><td>확인 2025-08-19 완료</td></tr>
        </table>
      `),
      new Response('{"noType":"PIG_NO","type":"PIG"}'),
      new Response(`
        <script>
          ignored </scriptx>
          <input id="srchPigNo" value="112345678901">
          <table><caption>도축ㆍ등급정보</caption>
            <tr><th>도축일자</th><td>2025-08-19</td></tr>
          </table>
        </script>
      `),
      new Response('{"noType":"PIG_NO","type":"PIG"}'),
      new Response(`<script>${"</scriptx".repeat(30_000)}></script>`),
      new Response('{"noType":"LOT_NO","type":"CATTLE"}'),
      new Response(`
        <span class="vol1">L01709271277007</span>
        <span class="vol1">L09999999999999</span>
        <a href="/mtracesearch/cattleNoSearch.do?cattleNo=002075264204">cattle</a>
      `),
      new Response('{"noType":"LOT_NO","type":"CATTLE"}'),
      new Response(`
        <span class="vol1">L01709271277007</span>
        <a href="/mtracesearch/cattleNoSearch.do?cattleNo=002075264204">cattle</a>
        <a href="javascript:newopen('111111111111');">mixed pig</a>
      `),
      new Response('{"noType":"LOT_NO","type":"CATTLE"}'),
      new Response(`
        <span class="vol1">L01709271277007</span>
        <a href="/mtracesearch/cattleNoSearch.do?cattleNo=0020752642041">bad cattle</a>
      `),
      new Response('{"noType":"LOT_NO","type":"CATTLE"}'),
      new Response(`
        <span class="vol1">L01709271277007</span>
        <a href="/mtracesearch/cattleNoSearch.do?cattleNo=002075264204">cattle</a>
        <a href="/mtracesearch/cattleNoSearch.do?cattleNo=002075264204">duplicate</a>
      `),
    ]
    const gateway = candidate({
      fetcher: async () => responses.shift() ?? new Response(null, { status: 500 }),
    })

    expect(await gateway.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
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
    expect(await gateway.lookupSlaughterPeriod(historyNumber("L01709271277007"))).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
    expect(await gateway.lookupSlaughterPeriod(historyNumber("L01709271277007"))).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
    expect(await gateway.lookupSlaughterPeriod(historyNumber("L01709271277007"))).toEqual({
      ok: false,
      error: { kind: "malformed_response" },
    })
  })

  test("MTRACE-007 rejects unknown records and bodies above the network budget", async () => {
    const candidate: unknown = Reflect.get(gatewayModule, "createMtracePublicGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return

    let declaredBodyCancelled = false
    const unknown = candidate({
      fetcher: async () => new Response("{}"),
    })
    const oversized = candidate({
      fetcher: async () =>
        new Response("x".repeat(1024 * 1024 + 1), {
          headers: { "Content-Type": "application/json" },
        }),
    })
    const declaredOversized = candidate({
      fetcher: async () =>
        new Response(
          new ReadableStream({
            cancel: () => {
              declaredBodyCancelled = true
            },
          }),
          { headers: { "Content-Length": String(1024 * 1024 + 1) } },
        ),
    })

    expect(await unknown.lookupSlaughterPeriod(historyNumber("112345678901"))).toEqual({
      ok: false,
      error: { kind: "unknown_record" },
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

  test("MTRACE-008 verifies readiness without a credential and preserves failure reasons", async () => {
    const candidate: unknown = Reflect.get(gatewayModule, "createMtracePublicGateway")
    expect(isMtraceGatewayFactory(candidate)).toBe(true)
    if (!isMtraceGatewayFactory(candidate)) return

    const requests: string[] = []
    const connected = candidate({
      fetcher: async (input, init) => {
        requests.push(`${String(input)}|${String(init?.body ?? "")}`)
        return requests.length === 1
          ? new Response('{"noType":"CATTLE_NO","type":"CATTLE"}')
          : new Response(`
              <input id="srchCattleNo" value="002 0752 6420 4">
              <table><caption>도축 및 가공정보</caption>
                <tr><th>도축일자</th><td>2017-09-20</td></tr>
              </table>
            `)
      },
    })
    const malformed = candidate({
      fetcher: async () => new Response("<html>not json</html>"),
    })
    const unknown = candidate({
      fetcher: async () => new Response("{}"),
    })
    const networkFailure = candidate({
      fetcher: async () => {
        throw new TypeError("offline")
      },
    })

    expect(await connected.checkConnection()).toEqual({ kind: "connected" })
    expect(requests[0]).toBe(
      "https://www.mtrace.go.kr/mtracesearch/mtraceSearchKr.do|searchNo=002075264204",
    )
    expect(await malformed.checkConnection()).toEqual({
      kind: "blocked",
      reason: "malformed_response",
    })
    expect(await unknown.checkConnection()).toEqual({
      kind: "blocked",
      reason: "contract_unverified",
    })
    expect(await networkFailure.checkConnection()).toEqual({
      kind: "blocked",
      reason: "network_failure",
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
