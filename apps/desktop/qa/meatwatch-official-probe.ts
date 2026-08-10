import { parseInventoryTable } from "../../../src/inventory-table.ts"
import { createMeatWatchRestGateway } from "../../../src/meatwatch-gateway.ts"

const officialSampleHistoryNumber = "803003009023"
const configuredSystemId = process.env["MEATWATCH_SYSTEM_ID"]?.trim()
const gateway = createMeatWatchRestGateway({
  systemId: configuredSystemId || "test2000",
})
const inventory = parseInventoryTable([
  ["품목", "상품명", "원산지", "이력번호"],
  ["수입 소고기", "공식 공개 샘플", "미국산", officialSampleHistoryNumber],
])
const historyNumber = inventory.ok ? inventory.rows[0]?.historyNumber : null
if (historyNumber === null || historyNumber === undefined) {
  throw new Error("Official MeatWatch probe history number could not be prepared")
}

const connection = await gateway.checkConnection()
if (connection.kind !== "connected") {
  throw new Error(`Official MeatWatch connection probe failed: ${connection.reason}`)
}
const lookup = await gateway.lookupSlaughterPeriod(historyNumber)
if (!lookup.ok) {
  throw new Error(`Official MeatWatch lookup probe failed: ${lookup.error.kind}`)
}
if (lookup.slaughterPeriod.startDate.toString() !== "2013-11-27") {
  throw new Error("Official MeatWatch sample slaughter start date changed")
}

process.stdout.write(
  `${JSON.stringify(
    {
      connection,
      historyNumber: officialSampleHistoryNumber,
      slaughterEndDate: lookup.slaughterPeriod.endDate?.toString() ?? null,
      slaughterStartDate: lookup.slaughterPeriod.startDate.toString(),
      systemIdSource: configuredSystemId === undefined ? "official_public_sample" : "environment",
    },
    null,
    2,
  )}\n`,
)
