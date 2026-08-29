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
    await page.waitForFunction(() => {
      const brandMark = document.querySelector(".brand-mark")
      return brandMark !== null && getComputedStyle(brandMark).width === "72px"
    })
    await page.getByRole("button", { name: "설정" }).click()
    await page.getByRole("heading", { level: 1, name: "설정" }).waitFor()

    const credentialSelector = page.getByLabel("Mtrace OpenAPI 인증키")
    const credentialCopy = page.getByText(
      "축산물이력제 오픈서비스 인증키 받기 화면에 표시된 API-KEY를 그대로 붙여 넣으세요.",
      { exact: true },
    )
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
    const credentialCopyVisible = await credentialCopy.isVisible()
    const keyMaxLength = await credentialSelector.getAttribute("maxlength")
    const keyType = await credentialSelector.getAttribute("type")
    const mtraceMode = await mtraceBanner.getAttribute("data-mode")
    if (keyCount !== 1) throw new Error(`Mtrace credential input is missing at ${width}px`)
    if (keyType !== "password") throw new Error(`Mtrace credential is not masked at ${width}px`)
    if (keyMaxLength !== "300") throw new Error(`Unexpected Mtrace key limit at ${width}px`)
    if (!credentialCopyVisible)
      throw new Error(`Mtrace credential guidance is missing at ${width}px`)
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
      credentialCopyVisible,
      credentialProbe: 'label="Mtrace OpenAPI 인증키"',
      keyCount,
      keyMaxLength,
      keyType,
      mtraceMode,
    })
    const mainContent = page.locator(".main-content")
    const connectionPanel = page.locator(".connection-panel")
    await mainContent.evaluate((element) => {
      element.scrollTop = 0
    })
    await page.screenshot({
      path: `${evidenceDirectory}/settings-${width}-top.png`,
      timeout: 60_000,
    })
    await connectionPanel.scrollIntoViewIfNeeded()
    await page.screenshot({
      path: `${evidenceDirectory}/settings-${width}-connection.png`,
      timeout: 60_000,
    })
    await credentialSelector.focus()
    await page
      .locator(".system-id-field")
      .filter({ has: credentialSelector })
      .screenshot({
        path: `${evidenceDirectory}/mtrace-field-focused-${width}.png`,
        timeout: 60_000,
      })
    await mtraceBanner.screenshot({
      path: `${evidenceDirectory}/mtrace-banner-${width}.png`,
      timeout: 60_000,
    })
    await page.setViewportSize({ height: 1400, width })
    await connectionPanel.scrollIntoViewIfNeeded()
    await connectionPanel.screenshot({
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
