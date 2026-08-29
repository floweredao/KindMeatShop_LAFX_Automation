/// <reference lib="dom" />

import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { z } from "zod"
import { assertQa } from "./provenance-workflow-support.ts"

const ActionLogSchema = z.array(
  z.strictObject({
    at: z.iso.datetime(),
    detail: z.record(z.string(), z.unknown()),
    event: z.string(),
    sessionId: z.string(),
  }),
)

export type ReviewFacts = {
  readonly activeElement: { readonly role: string | null; readonly text: string }
  readonly bodyScrollOwner: boolean
  readonly controlsAtLeast44: boolean
  readonly dialogHorizontalOverflow: boolean
  readonly dialogRect: { readonly bottom: number; readonly top: number }
  readonly documentHorizontalOverflow: boolean
  readonly footerVisible: boolean
  readonly h2Focused: boolean
  readonly headerTextVisible: boolean
  readonly headerVisible: boolean
  readonly titleRect: { readonly bottom: number; readonly top: number }
  readonly itemCount: number
  readonly recommendationCount: number
  readonly reviewBodyScrollable: boolean
  readonly viewport: { readonly height: number; readonly width: number }
}

export async function prepareEvidence(root: string): Promise<{
  readonly exceptions: string
  readonly happy: string
}> {
  const happy = path.join(root, "desktop", "happy")
  const exceptions = path.join(root, "desktop", "exceptions")
  await Promise.all([
    rm(happy, { force: true, recursive: true }),
    rm(exceptions, { force: true, recursive: true }),
  ])
  await Promise.all([mkdir(happy, { recursive: true }), mkdir(exceptions, { recursive: true })])
  return { exceptions, happy }
}

export async function removeAppleDouble(root: string): Promise<void> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const target = path.join(root, entry.name)
    if (entry.name.startsWith("._")) {
      await rm(target, { force: true, recursive: entry.isDirectory() })
    } else if (entry.isDirectory()) {
      await removeAppleDouble(target)
    }
  }
}

export async function writeJson(target: string, value: unknown): Promise<void> {
  await writeFile(target, `${JSON.stringify(value, null, 2)}\n`, "utf8")
}

export async function readActions(target: string) {
  return ActionLogSchema.parse(JSON.parse(await readFile(target, "utf8")))
}

export async function reviewFacts(page: Page): Promise<ReviewFacts> {
  return await page.evaluate(() => {
    const dialog = document.querySelector<HTMLDialogElement>(".history-review-dialog")
    if (dialog === null) throw new Error("History review dialog is missing")
    const body = dialog.querySelector<HTMLElement>(".history-review-body")
    const header = dialog.querySelector<HTMLElement>("header")
    const footer = dialog.querySelector<HTMLElement>("footer")
    const title = dialog.querySelector<HTMLHeadingElement>("h2")
    if (body === null || header === null || footer === null || title === null) {
      throw new Error("History review dialog is incomplete")
    }
    const visible = (element: HTMLElement) => {
      const rectangle = element.getBoundingClientRect()
      return rectangle.top >= 0 && rectangle.bottom <= window.innerHeight
    }
    const controls = [...dialog.querySelectorAll<HTMLElement>("button, input, label")]
    const active = document.activeElement
    const dialogRectangle = dialog.getBoundingClientRect()
    const dialogStyle = getComputedStyle(dialog)
    const bodyStyle = getComputedStyle(body)
    const titleRectangle = title.getBoundingClientRect()
    const titlePoint = document.elementFromPoint(
      titleRectangle.left + titleRectangle.width / 2,
      titleRectangle.top + titleRectangle.height / 2,
    )
    return {
      activeElement: {
        role: active?.getAttribute("role") ?? active?.tagName.toLocaleLowerCase() ?? null,
        text: active?.textContent?.trim() ?? "",
      },
      bodyScrollOwner:
        dialogStyle.overflow === "hidden" &&
        bodyStyle.overflowY === "auto" &&
        body.scrollHeight > body.clientHeight,
      controlsAtLeast44: controls.every((element) => {
        const rectangle = element.getBoundingClientRect()
        return rectangle.height >= 44 || element.matches('input[type="radio"]')
      }),
      dialogHorizontalOverflow: dialog.scrollWidth > dialog.clientWidth,
      dialogRect: { bottom: dialogRectangle.bottom, top: dialogRectangle.top },
      documentHorizontalOverflow:
        document.documentElement.scrollWidth > document.documentElement.clientWidth,
      footerVisible: visible(footer),
      h2Focused: document.activeElement === title,
      headerTextVisible:
        visible(title) &&
        title.checkVisibility() &&
        titlePoint !== null &&
        title.contains(titlePoint),
      headerVisible: visible(header),
      itemCount: dialog.querySelectorAll(".history-review-list > li").length,
      recommendationCount: dialog.querySelectorAll(".history-recommendation").length,
      reviewBodyScrollable: bodyStyle.overflowY === "auto",
      titleRect: { bottom: titleRectangle.bottom, top: titleRectangle.top },
      viewport: { height: window.innerHeight, width: window.innerWidth },
    }
  })
}

export async function assertPngs(directory: string): Promise<readonly string[]> {
  const entries = await readdir(directory)
  const screenshots = entries
    .filter((entry) => !entry.startsWith("._") && entry.endsWith(".png"))
    .toSorted()
  assertQa(screenshots.length > 0, `No screenshots in ${directory}`)
  for (const screenshot of screenshots) {
    const bytes = await readFile(path.join(directory, screenshot))
    assertQa(bytes.byteLength > 1_000, `Screenshot is empty: ${screenshot}`)
    assertQa(
      bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
      `Screenshot signature is not PNG: ${screenshot}`,
    )
    assertQa(bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0, `Bad PNG: ${screenshot}`)
  }
  return screenshots
}

export async function assertArtifactFiles(
  directory: string,
  required: readonly string[],
): Promise<void> {
  for (const name of required) {
    const bytes = await readFile(path.join(directory, name))
    assertQa(bytes.byteLength > 0, `Artifact is empty: ${path.join(directory, name)}`)
  }
}
