import { expect } from "bun:test"
import { parseInventoryTable } from "../src/inventory-table.ts"
import type { MeatWatchFetch, MeatWatchGateway } from "../src/meatwatch-gateway.ts"
import * as gatewayModule from "../src/meatwatch-gateway.ts"

export type MtraceOpenApiGatewayFactory = (options: {
  readonly fetcher?: MeatWatchFetch
  readonly serviceKey: string
}) => MeatWatchGateway

export function factory(): MtraceOpenApiGatewayFactory {
  const candidate: unknown = Reflect.get(gatewayModule, "createMtraceOpenApiGateway")
  expect(typeof candidate).toBe("function")
  if (typeof candidate !== "function") {
    throw new Error("Expected the Mtrace OpenAPI gateway factory")
  }
  return candidate as MtraceOpenApiGatewayFactory
}

export function historyNumber(value: string) {
  const result = parseInventoryTable([
    ["품목", "상품명", "원산지", "이력번호"],
    ["국내산 돼지고기", "항정살", "국내산", value],
  ])
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  const row = result.rows[0]
  if (row?.historyNumber === null || row?.historyNumber === undefined) {
    throw new Error("Expected a history number")
  }
  return row.historyNumber
}

export function xmlSlaughter(
  identifierTag: "cattleNo" | "pigNo",
  identifier: string,
  date: string,
) {
  return `
    <response>
      <header><resultCode>00</resultCode><resultMsg>OK</resultMsg></header>
      <body><items><item>
        <${identifierTag}>${identifier}</${identifierTag}>
        <butcheryYmd>${date}</butcheryYmd>
      </item></items></body>
    </response>
  `
}
