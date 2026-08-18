import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import ExcelJS from "exceljs"
import type { HistoryNumber } from "../src/inventory-table.ts"
import type { MeatWatchGateway, MeatWatchLookupError } from "../src/meatwatch-gateway.ts"
import { makeEditableLafxTestFixture } from "./lafx-test-fixture.ts"

export type SessionFixture = {
  readonly inventoryWorkbook: string
  readonly labelFolder: string
  readonly outputDirectory: string
  readonly root: string
  readonly sourceHashes: () => Promise<Readonly<Record<string, string>>>
}

export async function createSessionFixture(
  rows: readonly (readonly [string, string, string, string | null])[],
  labels: readonly string[],
  embeddedHistoryNumber = "951089200145",
): Promise<SessionFixture> {
  const root = await mkdtemp(join(tmpdir(), "kindmeat-session-"))
  const labelFolder = join(root, "labels")
  const inventoryWorkbook = join(root, "inventory.xlsx")
  const outputDirectory = join(root, "output")
  await mkdir(labelFolder)
  for (const label of labels) {
    const labelPath = join(labelFolder, label)
    await mkdir(dirname(labelPath), { recursive: true })
    await writeFile(labelPath, makeEditableLafxTestFixture(embeddedHistoryNumber))
  }

  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("이력번호")
  sheet.addRow(["품목", "상품명", "원산지", "이력번호"])
  for (const row of rows) {
    sheet.addRow([...row])
  }
  await workbook.xlsx.writeFile(inventoryWorkbook)

  return {
    inventoryWorkbook,
    labelFolder,
    outputDirectory,
    root,
    sourceHashes: async () => {
      const paths = [inventoryWorkbook, ...labels.map((label) => join(labelFolder, label))]
      const hashes = await Promise.all(
        paths.map(async (path) => [
          path,
          createHash("sha256")
            .update(await readFile(path))
            .digest("hex"),
        ]),
      )
      return Object.fromEntries(hashes)
    },
  }
}

export async function removeSessionFixture(fixture: SessionFixture): Promise<void> {
  await rm(fixture.root, { force: true, recursive: true })
}

export function createFixtureGateway(
  periods: Readonly<Record<string, string>>,
  beforeLookup?: (historyNumber: string) => Promise<void>,
): { readonly gateway: MeatWatchGateway; readonly lookups: string[] } {
  const lookups: string[] = []
  return {
    gateway: {
      checkConnection: async () => ({ kind: "connected" }),
      lookupSlaughterPeriod: async (historyNumber: HistoryNumber) => {
        const value = String(historyNumber)
        lookups.push(value)
        await beforeLookup?.(value)
        const startDate = periods[value]
        return startDate === undefined
          ? { ok: false, error: { kind: "unknown_record" } }
          : {
              ok: true,
              slaughterPeriod: {
                endDate: null,
                startDate: Temporal.PlainDate.from(startDate),
              },
            }
      },
    },
    lookups,
  }
}

export function createFailingGateway(error: MeatWatchLookupError): MeatWatchGateway {
  return {
    checkConnection: async () => ({ kind: "connected" }),
    lookupSlaughterPeriod: async () => ({ ok: false, error }),
  }
}
