import { describe, expect, test } from "bun:test"
import type { MeatWatchGateway, MeatWatchLookupResult } from "../src/meatwatch-gateway.ts"
import * as gatewayModule from "../src/meatwatch-gateway.ts"
import { historyNumber } from "./mtrace-test-support.ts"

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

function routedFactory(): RoutedGatewayFactory {
  const candidate: unknown = Reflect.get(gatewayModule, "createRoutedHistoryGateway")
  expect(typeof candidate).toBe("function")
  if (typeof candidate !== "function") throw new Error("Expected routed gateway factory")
  return candidate as RoutedGatewayFactory
}

describe("history provider routing", () => {
  test("provider_routing_sends_import_and_domestic_numbers_to_exactly_one_source", async () => {
    const calls: string[] = []
    const unknown: MeatWatchLookupResult = { ok: false, error: { kind: "unknown_record" } }
    const gateway = routedFactory()({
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
    const checks: string[] = []
    const gateway = routedFactory()({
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
