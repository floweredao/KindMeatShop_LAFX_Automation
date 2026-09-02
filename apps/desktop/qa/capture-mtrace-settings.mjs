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
const bannerMetrics = []
const bannerModes = ["approval_pending", "contract_unverified", "unconfigured"]

async function installBannerScenario(page, mode) {
  await page.addInitScript((mtraceMode) => {
    const settings = {
      archiveDirectory: "",
      inventoryWorkbook: "",
      labelFolder: "",
      meatWatchSystemId: "",
      mtraceServiceKey: mtraceMode === "unconfigured" ? "" : "masked-portal-key",
      openAtLogin: false,
      outputDirectory: "",
    }
    const meatwatch = {
      kind: "unavailable",
      reason: "unconfigured",
      source: "meatwatch_import",
    }
    const mtrace = {
      kind: "unavailable",
      reason: mtraceMode,
      source: "mtrace_domestic",
    }
    const snapshot = {
      connection: { kind: "blocked", reason: "unconfigured" },
      settings,
      traceReadiness: { meatwatchImport: meatwatch, mtraceDomestic: mtrace },
    }
    Object.defineProperty(window, "kindMeatDesktop", {
      configurable: true,
      value: {
        checkSourceConnection: async (request) =>
          request.source === "mtrace_domestic" ? mtrace : meatwatch,
        chooseArchiveDirectory: async () => null,
        chooseExcludedLabels: async () => [],
        chooseIndividualLabel: async () => null,
        chooseInventoryWorkbook: async () => null,
        chooseLabelFolder: async () => null,
        chooseOutputDirectory: async () => null,
        getConnection: async () => snapshot.connection,
        getSnapshot: async () => snapshot,
        listLabelFiles: async () => ({ kind: "loaded", labelFolder: "", relativePaths: [] }),
        openSplitLabelFolders: async () => ({ kind: "unavailable", message: "QA" }),
        runValidation: async () => ({ kind: "blocked", message: "QA", reason: "qa" }),
        saveSettings: async (nextSettings) => ({ ...snapshot, settings: nextSettings }),
      },
    })
  }, mode)
}

async function openSettings(page) {
  await page.goto(targetUrl, { timeout: 60_000, waitUntil: "domcontentloaded" })
  await page.getByRole("heading", { level: 1, name: "전체 라벨 수정" }).waitFor()
  await page.getByRole("button", { name: "설정" }).click()
  await page.getByRole("heading", { level: 1, name: "설정" }).waitFor()
}

try {
  for (const width of [375, 768, 1280]) {
    const page = await browser.newPage({ viewport: { height: 800, width } })
    await openSettings(page)
    await page.waitForFunction(() => {
      const brandMark = document.querySelector(".brand-mark")
      return brandMark !== null && getComputedStyle(brandMark).width === "72px"
    })

    const credentialSelector = page.getByLabel("Mtrace OpenAPI 인증키")
    const credentialCopy = page.locator("#mtrace-service-key-hint")
    const mtraceBanner = page.locator('[data-source="mtrace_domestic"]')
    const measured = await page.evaluate((viewportWidth) => {
      const hint = document.getElementById("mtrace-service-key-hint")
      if (hint === null) throw new Error("Mtrace credential hint is missing")
      const hintStyle = getComputedStyle(hint)
      const hintRange = document.createRange()
      hintRange.selectNodeContents(hint)
      const hintLineTops = new Set(
        [...hintRange.getClientRects()].map((rectangle) => Math.round(rectangle.top)),
      )
      return {
        bodyWidth: document.body.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        hintClientWidth: hint.clientWidth,
        hintFontSize: hintStyle.fontSize,
        hintLineCount: hintLineTops.size,
        hintLineHeight: hintStyle.lineHeight,
        hintScrollWidth: hint.scrollWidth,
        mainClientWidth: document.querySelector(".main-content")?.clientWidth ?? null,
        mainScrollWidth: document.querySelector(".main-content")?.scrollWidth ?? null,
        viewportWidth,
      }
    }, width)
    const keyCount = await credentialSelector.count()
    const credentialContract = await credentialSelector.getAttribute("data-credential-contract")
    const credentialCopyText = await credentialCopy.innerText()
    const credentialCopyVisible = await credentialCopy.isVisible()
    const keyMaxLength = await credentialSelector.getAttribute("maxlength")
    const keyType = await credentialSelector.getAttribute("type")
    const mtraceMode = await mtraceBanner.getAttribute("data-mode")
    if (keyCount !== 1) throw new Error(`Mtrace credential input is missing at ${width}px`)
    if (credentialContract !== "data-go-kr:15058923") {
      throw new Error(`Unexpected Mtrace credential contract at ${width}px`)
    }
    if (keyType !== "password") throw new Error(`Mtrace credential is not masked at ${width}px`)
    if (keyMaxLength !== "300") throw new Error(`Unexpected Mtrace key limit at ${width}px`)
    if (!credentialCopyVisible)
      throw new Error(`Mtrace credential guidance is missing at ${width}px`)
    if (mtraceMode !== "unchecked") {
      throw new Error(`Unexpected browser-scenario Mtrace mode at ${width}px: ${mtraceMode}`)
    }
    if (
      measured.bodyWidth > measured.clientWidth ||
      measured.hintScrollWidth > measured.hintClientWidth ||
      (measured.mainScrollWidth ?? 0) > (measured.mainClientWidth ?? 0)
    ) {
      throw new Error(`Horizontal overflow at ${width}px: ${JSON.stringify(measured)}`)
    }
    metrics.push({
      ...measured,
      credentialContract,
      credentialCopy: credentialCopyText,
      credentialCopyVisible,
      credentialProbe: 'label="Mtrace OpenAPI 인증키"',
      keyCount,
      keyMaxLength,
      keyType,
      mtraceMode,
    })
    const uncheckedDimensions = await mtraceBanner.evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }))
    bannerMetrics.push({
      ...uncheckedDimensions,
      detail: await mtraceBanner.locator("small").innerText(),
      mode: "unchecked",
      title: await mtraceBanner.locator("strong").innerText(),
      viewportWidth: width,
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

    for (const mode of bannerModes) {
      const statePage = await browser.newPage({ viewport: { height: 800, width } })
      await installBannerScenario(statePage, mode)
      await openSettings(statePage)
      const stateBanner = statePage.locator(`[data-source="mtrace_domestic"][data-mode="${mode}"]`)
      await stateBanner.waitFor()
      const title = await stateBanner.locator("strong").innerText()
      const detail = await stateBanner.locator("small").innerText()
      const dimensions = await stateBanner.evaluate((element) => ({
        clientWidth: element.clientWidth,
        scrollWidth: element.scrollWidth,
      }))
      if (dimensions.scrollWidth > dimensions.clientWidth) {
        throw new Error(`Mtrace ${mode} banner overflows at ${width}px`)
      }
      bannerMetrics.push({ ...dimensions, detail, mode, title, viewportWidth: width })
      await stateBanner.screenshot({
        path: `${evidenceDirectory}/mtrace-banner-${mode}-${width}.png`,
        timeout: 60_000,
      })
      await statePage.setViewportSize({ height: 1400, width })
      const stateConnectionPanel = statePage.locator(".connection-panel")
      await stateConnectionPanel.scrollIntoViewIfNeeded()
      await stateConnectionPanel.screenshot({
        path: `${evidenceDirectory}/connection-panel-${mode}-${width}.png`,
        timeout: 60_000,
      })
      await statePage.close()
    }
  }
} finally {
  await browser.close()
}

await writeFile(
  `${evidenceDirectory}/metrics.json`,
  `${JSON.stringify({ bannerStates: bannerMetrics, settings: metrics }, null, 2)}\n`,
  "utf8",
)
