import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import { locateLafxHistoryNumber } from "../src/lafx-editable-fields.ts"
import { inventoryProductIdentityKey } from "../src/product-mapping.ts"
import { runValidationSession } from "../src/validation-session.ts"
import {
  createFixtureGateway,
  createSessionFixture,
  removeSessionFixture,
} from "./session-test-support.ts"

const labelPath = "돼지고기/목살500g(구이용).lafx"
const firstHistory = "951089200145"
const secondHistory = "915047900063"
const product = { category: "수입 돼지고기", productName: "목살", origin: "독일" }

test("same-product histories publish one label using the uniquely latest verified period", async () => {
  const fixture = await createSessionFixture(
    [
      ["수입 돼지고기", "목살", "독일", firstHistory],
      ["수입 돼지고기", "목살", "독일", secondHistory],
    ],
    [labelPath],
  )
  try {
    const before = await fixture.sourceHashes()
    const { gateway, lookups } = createFixtureGateway({
      [firstHistory]: "2026-01-01",
      [secondHistory]: "2026-02-01",
    })
    const result = await runValidationSession(
      {
        ...fixture,
        manufacturingDate: Temporal.PlainDate.from("2026-09-13"),
        sessionId: "latest-product-history",
      },
      { meatWatch: gateway },
    )
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(JSON.stringify(result.error))
    expect(result.modifiedFiles).toEqual([labelPath])
    expect(result.failedFiles).toEqual([])
    expect(result.historySources).toEqual([{ relativePath: labelPath, source: "xlsx" }])
    if (result.output?.currentPath == null) throw new Error("No published output")
    const bytes = await readFile(join(result.output.currentPath, labelPath))
    expect(String(locateLafxHistoryNumber(bytes))).toBe(secondHistory)
    expect(lookups.toSorted()).toEqual([firstHistory, secondHistory].toSorted())
    expect(await fixture.sourceHashes()).toEqual(before)
  } finally {
    await removeSessionFixture(fixture)
  }
})

test("tied product histories resolve without asking and never produce duplicate patches", async () => {
  const fixture = await createSessionFixture(
    [
      ["수입 돼지고기", "목살", "독일", firstHistory],
      ["수입 돼지고기", "목살", "독일", secondHistory],
    ],
    [labelPath],
  )
  try {
    const { gateway } = createFixtureGateway({
      [firstHistory]: "2026-02-01",
      [secondHistory]: "2026-02-01",
    })
    const input = {
      ...fixture,
      manufacturingDate: Temporal.PlainDate.from("2026-09-13"),
      sessionId: "tied-product-histories",
    }
    const automatic = await runValidationSession(input, { meatWatch: gateway })
    if (!automatic.ok) throw new Error(JSON.stringify(automatic.error))
    expect(automatic.modifiedFiles).toEqual([labelPath])
    if (automatic.output?.currentPath == null) throw new Error("No automatic output")
    expect(
      String(
        locateLafxHistoryNumber(await readFile(join(automatic.output.currentPath, labelPath))),
      ),
    ).toBe([firstHistory, secondHistory].toSorted()[0] ?? "")
    const chosen = await runValidationSession(input, {
      meatWatch: gateway,
      historyChoices: new Map([
        [
          labelPath,
          {
            productMappingKey: inventoryProductIdentityKey(product),
            historyNumber: firstHistory,
            candidateHistoryNumbers: [firstHistory, secondHistory],
          },
        ],
      ]),
    })
    expect(chosen.ok).toBe(true)
    if (!chosen.ok) throw new Error(JSON.stringify(chosen.error))
    expect(chosen.modifiedFiles).toEqual([labelPath])
    if (chosen.output?.currentPath == null) throw new Error("No chosen output")
    expect(
      String(locateLafxHistoryNumber(await readFile(join(chosen.output.currentPath, labelPath)))),
    ).toBe(firstHistory)
  } finally {
    await removeSessionFixture(fixture)
  }
})
