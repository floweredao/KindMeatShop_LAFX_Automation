import { describe, expect, test } from "bun:test"
import { parseMtraceOpenApiLotMembers } from "../src/mtrace-openapi-response.ts"
import { factory, historyNumber, xmlSlaughter } from "./mtrace-test-support.ts"

function lotResponse(items: string) {
  return `<response><header><resultCode>00</resultCode></header>
    <body><items>${items}</items></body></response>`
}

describe("Mtrace typed lot responses without a lot-number echo", () => {
  test("verifies every pig member before choosing the slaughter period", async () => {
    // Given
    const requests: { readonly number: string | null; readonly option: string | null }[] = []
    const gateway = factory()({
      fetcher: async (input) => {
        const url = new URL(String(input))
        const number = url.searchParams.get("traceNo")
        const option = url.searchParams.get("optionNo")
        requests.push({ number, option })
        if (option === "9") {
          return new Response(
            lotResponse(
              ["112345678901", "112345678902"]
                .map(
                  (member) => `<item><pigNo>${member}</pigNo>
                    <butcheryYmd>20250801</butcheryYmd>
                    <infoType>9</infoType><traceNoType>PIG|LOT_NO</traceNoType></item>`,
                )
                .join(""),
            ),
          )
        }
        return new Response(
          xmlSlaughter("pigNo", number ?? "", number === "112345678901" ? "20250821" : "20250819"),
        )
      },
      serviceKey: "synthetic-key",
    })

    // When
    const result = await gateway.lookupSlaughterPeriod(historyNumber("L12508210000001"))

    // Then
    expect(requests).toEqual([
      { number: "L12508210000001", option: "9" },
      { number: "112345678901", option: "3" },
      { number: "112345678902", option: "3" },
    ])
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error("Expected a verified lot")
    expect(result.slaughterPeriod.startDate.toString()).toBe("2025-08-19")
    expect(result.slaughterPeriod.endDate?.toString()).toBe("2025-08-21")
  })

  test("accepts a cattle member only with the matching typed lot response", () => {
    // Given
    const source = lotResponse(`<item><cattleNo>002000000001</cattleNo>
      <infoType>9</infoType><traceNoType>CATTLE|LOT_NO</traceNoType></item>`)

    // When
    const result = parseMtraceOpenApiLotMembers(source, "L02508210000001", "cattle")

    // Then
    expect(result).toEqual({ ok: true, value: ["002000000001"] })
  })

  test("blocks a typed lot when an individual member cannot be verified", async () => {
    // Given
    const options: (string | null)[] = []
    const gateway = factory()({
      fetcher: async (input) => {
        const option = new URL(String(input)).searchParams.get("optionNo")
        options.push(option)
        return new Response(
          option === "9"
            ? lotResponse(`<item><pigNo>112345678901</pigNo>
                <infoType>9</infoType><traceNoType>PIG|LOT_NO</traceNoType></item>`)
            : "<response><resultCode>03</resultCode><totalCount>0</totalCount></response>",
        )
      },
      serviceKey: "synthetic-key",
    })

    // When
    const result = await gateway.lookupSlaughterPeriod(historyNumber("L12508210000001"))

    // Then
    expect(options).toEqual(["9", "3"])
    expect(result).toEqual({ ok: false, error: { kind: "unknown_record" } })
  })

  const invalidItems = [
    ["missing metadata", "<pigNo>112345678901</pigNo>"],
    ["missing record type", "<pigNo>112345678901</pigNo><infoType>9</infoType>"],
    [
      "wrong option",
      "<pigNo>112345678901</pigNo><infoType>3</infoType><traceNoType>PIG|LOT_NO</traceNoType>",
    ],
    [
      "wrong species",
      "<pigNo>112345678901</pigNo><infoType>9</infoType><traceNoType>CATTLE|LOT_NO</traceNoType>",
    ],
    [
      "individual record type",
      "<pigNo>112345678901</pigNo><infoType>9</infoType><traceNoType>PIG|PIG_NO</traceNoType>",
    ],
    [
      "duplicate option",
      "<pigNo>112345678901</pigNo><infoType>9</infoType><infoType>9</infoType><traceNoType>PIG|LOT_NO</traceNoType>",
    ],
    [
      "duplicate record type",
      "<pigNo>112345678901</pigNo><infoType>9</infoType><traceNoType>PIG|LOT_NO</traceNoType><traceNoType>PIG|LOT_NO</traceNoType>",
    ],
    [
      "conflicting lot echo",
      "<lotNo>L12508210000999</lotNo><pigNo>112345678901</pigNo><infoType>9</infoType><traceNoType>PIG|LOT_NO</traceNoType>",
    ],
    [
      "empty lot echo",
      "<lotNo></lotNo><pigNo>112345678901</pigNo><infoType>9</infoType><traceNoType>PIG|LOT_NO</traceNoType>",
    ],
    [
      "self-closing lot echo",
      "<lotNo/><pigNo>112345678901</pigNo><infoType>9</infoType><traceNoType>PIG|LOT_NO</traceNoType>",
    ],
    [
      "nested lot echo",
      "<lotNo><lotNo>L12508210000999</lotNo></lotNo><pigNo>112345678901</pigNo><infoType>9</infoType><traceNoType>PIG|LOT_NO</traceNoType>",
    ],
    [
      "opposite member",
      "<pigNo>112345678901</pigNo><cattleNo>002000000001</cattleNo><infoType>9</infoType><traceNoType>PIG|LOT_NO</traceNoType>",
    ],
    [
      "invalid member",
      "<pigNo>212345678901</pigNo><infoType>9</infoType><traceNoType>PIG|LOT_NO</traceNoType>",
    ],
  ] as const

  for (const [name, fields] of invalidItems) {
    test(`rejects ${name} instead of trusting an unbound member`, () => {
      // Given
      const source = lotResponse(`<item>${fields}</item>`)

      // When
      const result = parseMtraceOpenApiLotMembers(source, "L12508210000001", "pig")

      // Then
      expect(result).toEqual({ ok: false, error: { kind: "malformed_response" } })
    })
  }

  test("reports an explicitly empty lot as an unknown record", () => {
    // Given: the shape Mtrace returned for an unregistered pig lot (resultCode 00, <items/>)
    const source = `<response><header><resultCode>00</resultCode>
      <resultMsg>NORMAL SERVICE.</resultMsg></header><body><items/></body></response>`

    // When
    const empty = parseMtraceOpenApiLotMembers(source, "L12604280032001", "pig")
    const missing = parseMtraceOpenApiLotMembers(
      "<response><header><resultCode>00</resultCode></header><body></body></response>",
      "L12604280032001",
      "pig",
    )

    // Then
    expect(empty).toEqual({ ok: false, error: { kind: "unknown_record" } })
    expect(missing).toEqual({ ok: false, error: { kind: "malformed_response" } })
  })

  test("rejects duplicate members even when both items have valid metadata", () => {
    // Given
    const item = `<item><pigNo>112345678901</pigNo>
      <infoType>9</infoType><traceNoType>PIG|LOT_NO</traceNoType></item>`

    // When
    const result = parseMtraceOpenApiLotMembers(
      lotResponse(item.repeat(2)),
      "L12508210000001",
      "pig",
    )

    // Then
    expect(result).toEqual({ ok: false, error: { kind: "malformed_response" } })
  })
})
