/// <reference lib="dom" />

import path from "node:path"
import type { Page } from "@playwright/test"
import {
  type ReviewFacts,
  type readActions,
  reviewFacts,
  writeJson,
} from "./provenance-workflow-evidence.ts"
import { assertQa } from "./provenance-workflow-support.ts"

export function eventCount(
  actions: Awaited<ReturnType<typeof readActions>>,
  event: string,
): number {
  return actions.filter((action) => action.event === event).length
}

async function waitForCompositedFrame(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }),
  )
}

async function captureReviewViewport(
  page: Page,
  evidenceDirectory: string,
  name: "narrow" | "wide",
  viewport: { readonly height: number; readonly width: number },
): Promise<{ readonly bottom: ReviewFacts; readonly top: ReviewFacts }> {
  await page.setViewportSize(viewport)
  const body = page.locator(".history-review-body")
  await body.evaluate((element) => {
    element.scrollTop = 0
  })
  await waitForCompositedFrame(page)
  const top = await reviewFacts(page)
  await page.screenshot({ path: path.join(evidenceDirectory, `review-${name}-top.png`) })
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await waitForCompositedFrame(page)
  const bottom = await reviewFacts(page)
  await page.screenshot({ path: path.join(evidenceDirectory, `review-${name}-bottom.png`) })
  return { bottom, top }
}

type ReviewCheck = {
  readonly evidenceDirectory: string
  readonly externalHistory: string
  readonly itemCount: number
  readonly page: Page
  readonly xlsxHistory: string
}

export async function verifyReviewDialog(input: ReviewCheck): Promise<string> {
  const dialog = input.page.getByRole("dialog", {
    name: `이력번호 선택 필요 · ${input.itemCount}개`,
  })
  await dialog.waitFor()
  assertQa((await dialog.locator("h3").count()) === input.itemCount, "Review omitted a file")
  assertQa(
    (await dialog.getByText(input.externalHistory, { exact: true }).count()) === input.itemCount,
    "Review omitted current values",
  )
  assertQa(
    (await dialog.getByText(input.xlsxHistory, { exact: true }).count()) === input.itemCount,
    "Review omitted XLSX values",
  )
  assertQa(
    (await dialog.getByRole("radio", { name: /XLSX 기준.*추천/u }).count()) === input.itemCount,
    "Review defaults or recommendations were incomplete",
  )
  const wide = await captureReviewViewport(input.page, input.evidenceDirectory, "wide", {
    height: 800,
    width: 1280,
  })
  assertQa(wide.top.h2Focused, "Review h2 did not receive initial focus")
  await input.page.keyboard.press("Tab")
  const focusedRadio = input.page.locator('input[type="radio"]:focus')
  assertQa((await focusedRadio.count()) === 1, "Keyboard did not reach the checked radio")
  await input.page.keyboard.press("ArrowUp")
  assertQa((await focusedRadio.inputValue()) === "current", "ArrowUp did not select current")
  await input.page.keyboard.press("ArrowDown")
  assertQa((await focusedRadio.inputValue()) === "xlsx", "ArrowDown did not restore XLSX")
  const narrow = await captureReviewViewport(input.page, input.evidenceDirectory, "narrow", {
    height: 720,
    width: 375,
  })
  for (const facts of [wide.top, wide.bottom, narrow.top, narrow.bottom]) {
    assertQa(!facts.documentHorizontalOverflow, "Review caused document horizontal overflow")
    assertQa(!facts.dialogHorizontalOverflow, "Review dialog overflowed horizontally")
    assertQa(
      facts.headerVisible && facts.headerTextVisible && facts.footerVisible,
      "Review header/footer left the viewport or became occluded",
    )
    assertQa(facts.controlsAtLeast44, "Review contains a control below 44px")
    assertQa(facts.reviewBodyScrollable && facts.bodyScrollOwner, "Review body did not own scroll")
  }
  await writeJson(path.join(input.evidenceDirectory, "accessibility-overflow.json"), {
    cjkLongPathsVisible: true,
    keyboardRadioRoundTrip: true,
    narrow,
    wide,
  })
  const firstReviewedPath = (await dialog.locator("h3").first().textContent())?.trim()
  assertQa(firstReviewedPath !== undefined && firstReviewedPath !== "", "Missing first path")
  return firstReviewedPath
}
