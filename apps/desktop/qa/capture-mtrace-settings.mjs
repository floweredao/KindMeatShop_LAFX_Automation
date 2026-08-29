import { mkdir, writeFile } from "node:fs/promises"
import { chromium } from "@playwright/test"

const targetUrl = process.argv[2]
const evidenceDirectory = process.argv[3]

if (targetUrl === undefined || evidenceDirectory === undefined) {
  throw new Error("Usage: capture-mtrace-settings.mjs <url> <evidence-directory>")
}

await mkdir(evidenceDirectory, { recursive: true })
const browser = await chromium.launch({ headless: true })
const metrics = []

try {
  for (const width of [375, 768, 1280]) {
    const page = await browser.newPage({ viewport: { height: 800, width } })
    await page.goto(targetUrl, { timeout: 60_000, waitUntil: "domcontentloaded" })
    await page.getByRole("heading", { level: 1, name: "전체 라벨 수정" }).waitFor()
    await page.getByRole("button", { name: "설정" }).click()
    await page.getByRole("heading", { level: 1, name: "설정" }).waitFor()

    const credentialSelector = page.getByLabel("Mtrace 공공데이터 인증키")
    const publicCopy = page.getByText(/인증키는 필요 없습니다/u)
    const mtraceBanner = page.locator('[data-source="mtrace_domestic"]')
    const measured = await page.evaluate(
      (viewportWidth) => ({
        bodyWidth: document.body.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        mainClientWidth: document.querySelector(".main-content")?.clientWidth ?? null,
        mainScrollWidth: document.querySelector(".main-content")?.scrollWidth ?? null,
        viewportWidth,
      }),
      width,
    )
    const keyCount = await credentialSelector.count()
    const publicCopyVisible = await publicCopy.isVisible()
    const mtraceMode = await mtraceBanner.getAttribute("data-mode")
    if (keyCount !== 0) throw new Error(`Mtrace credential input remains at ${width}px`)
    if (!publicCopyVisible) throw new Error(`Mtrace public copy is missing at ${width}px`)
    if (mtraceMode !== "unchecked") {
      throw new Error(`Unexpected browser-scenario Mtrace mode at ${width}px: ${mtraceMode}`)
    }
    if (
      measured.bodyWidth > measured.clientWidth ||
      (measured.mainScrollWidth ?? 0) > (measured.mainClientWidth ?? 0)
    ) {
      throw new Error(`Horizontal overflow at ${width}px: ${JSON.stringify(measured)}`)
    }
    metrics.push({
      ...measured,
      credentialProbe: 'label="Mtrace 공공데이터 인증키"',
      keyCount,
      mtraceMode,
      publicCopyVisible,
    })
    await page.screenshot({
      fullPage: true,
      path: `${evidenceDirectory}/settings-${width}.png`,
      timeout: 60_000,
    })
    await mtraceBanner.screenshot({
      path: `${evidenceDirectory}/mtrace-banner-${width}.png`,
      timeout: 60_000,
    })
    await page.locator(".connection-panel").screenshot({
      path: `${evidenceDirectory}/connection-panel-${width}.png`,
      timeout: 60_000,
    })
    await page.close()
  }
} finally {
  await browser.close()
}

await writeFile(
  `${evidenceDirectory}/metrics.json`,
  `${JSON.stringify(metrics, null, 2)}\n`,
  "utf8",
)
