import { mkdir, writeFile } from "node:fs/promises"
import { chromium } from "@playwright/test"

const targetUrl = process.argv[2]
const evidenceDirectory = process.argv[3]

if (targetUrl === undefined || evidenceDirectory === undefined) {
  throw new Error("Usage: capture-product.mjs <url> <evidence-directory>")
}

await mkdir(evidenceDirectory, { recursive: true })

const browser = await chromium.launch({
  ...(process.env.KINDMEAT_CAPTURE_BROWSER_CHANNEL === undefined
    ? {}
    : { channel: process.env.KINDMEAT_CAPTURE_BROWSER_CHANNEL }),
  headless: true,
})
const metrics = []
const screenshotTimeout = 60_000

async function capturePage(page, path, width) {
  if (width < 601) {
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ fullPage: true, path, timeout: screenshotTimeout })
    return
  }
  await page.screenshot({ path, timeout: screenshotTimeout })
}

async function openProductPage(page, url, heading) {
  await page.goto(url, { timeout: 60_000, waitUntil: "domcontentloaded" })
  await page.getByRole("heading", { level: 1, name: heading }).waitFor()
}

async function waitForEnabledButton(page, name) {
  await page.getByRole("button", { name }).evaluate(
    (element) =>
      new Promise((resolve, reject) => {
        if (!(element instanceof HTMLButtonElement)) {
          reject(new Error("Expected a button element"))
          return
        }
        if (!element.disabled) {
          resolve()
          return
        }
        const timeout = window.setTimeout(() => {
          observer.disconnect()
          reject(new Error("Button did not become enabled"))
        }, 10_000)
        const observer = new MutationObserver(() => {
          if (!element.disabled) {
            window.clearTimeout(timeout)
            observer.disconnect()
            resolve()
          }
        })
        observer.observe(element, { attributeFilter: ["disabled"], attributes: true })
      }),
  )
}

try {
  for (const width of [375, 768, 960, 1024, 1280, 1600]) {
    const validationPage = await browser.newPage({ viewport: { height: 800, width } })
    await openProductPage(validationPage, targetUrl, "라벨 검증")
    await validationPage.getByRole("heading", { name: "이번 작업 파일 내역" }).waitFor()
    await capturePage(validationPage, `${evidenceDirectory}/validation-${width}-top.png`, width)
    if (width >= 601) {
      await validationPage.locator(".main-content").evaluate((element) => {
        element.scrollTop = element.scrollHeight
      })
      await capturePage(
        validationPage,
        `${evidenceDirectory}/validation-${width}-bottom.png`,
        width,
      )
    }

    const validationMetrics = await validationPage.evaluate((viewportWidth) => {
      const action = document.querySelector(".primary-action")
      const main = document.querySelector(".main-content")
      return {
        actionDisabled: action?.hasAttribute("disabled") ?? null,
        bodyWidth: document.body.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        expiredCount: document.querySelectorAll('.notice-list li[data-severity="expired"]').length,
        mainClientHeight: main?.clientHeight ?? null,
        mainScrollHeight: main?.scrollHeight ?? null,
        page: "validation",
        viewportWidth,
        warningCount: document.querySelectorAll('.notice-list li[data-severity="warning"]').length,
      }
    }, width)
    if (validationMetrics.bodyWidth > validationMetrics.clientWidth) {
      throw new Error(
        `Validation page overflows horizontally at ${width}px: ${validationMetrics.bodyWidth}px > ${validationMetrics.clientWidth}px`,
      )
    }
    metrics.push(validationMetrics)

    await validationPage.getByRole("button", { name: "설정" }).click()
    await validationPage.getByRole("heading", { level: 1, name: "설정" }).waitFor()
    const focusAfterNavigation = await validationPage.evaluate(() => ({
      tagName: document.activeElement?.tagName ?? null,
      textContent: document.activeElement?.textContent?.trim() ?? null,
    }))
    await validationPage.locator(".main-content").evaluate((element) => {
      element.scrollTop = 0
    })
    await validationPage.mouse.move(0, 0)
    await capturePage(validationPage, `${evidenceDirectory}/settings-${width}.png`, width)
    if (width >= 601) {
      await validationPage.locator(".main-content").evaluate((element) => {
        element.scrollTop = element.scrollHeight
      })
      await capturePage(validationPage, `${evidenceDirectory}/settings-${width}-bottom.png`, width)
    }
    const settingsMetrics = await validationPage.evaluate(
      ({ focusAfterNavigation, viewportWidth }) => ({
        bodyWidth: document.body.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        focusAfterNavigation,
        page: "settings",
        pathFieldCount: document.querySelectorAll(".file-setting-field").length,
        saveDisabled:
          document.querySelector(".product-primary-button")?.hasAttribute("disabled") ?? null,
        viewportWidth,
      }),
      { focusAfterNavigation, viewportWidth: width },
    )
    if (settingsMetrics.bodyWidth > settingsMetrics.clientWidth) {
      throw new Error(
        `Settings page overflows horizontally at ${width}px: ${settingsMetrics.bodyWidth}px > ${settingsMetrics.clientWidth}px`,
      )
    }
    metrics.push(settingsMetrics)
    await validationPage.close()

    const noticeUrl = new URL(targetUrl)
    noticeUrl.searchParams.set("scenario", "notices")
    const noticePage = await browser.newPage({ viewport: { height: 800, width } })
    await openProductPage(noticePage, noticeUrl.toString(), "라벨 검증")
    await noticePage.getByText("한우 등심(803003009023), 최대 소비기한 2일 지남").waitFor()
    await waitForEnabledButton(noticePage, "소고기·돼지고기 폴더 나란히 열기")
    await capturePage(noticePage, `${evidenceDirectory}/notices-${width}.png`, width)
    if (width >= 601) {
      await noticePage.locator(".main-content").evaluate((element) => {
        element.scrollTop = element.scrollHeight
      })
      await capturePage(noticePage, `${evidenceDirectory}/notices-${width}-bottom.png`, width)
    }
    const noticeMetrics = await noticePage.evaluate(
      (viewportWidth) => ({
        bodyWidth: document.body.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        expiredCount: document.querySelectorAll('.notice-list li[data-severity="expired"]').length,
        outputFoldersDisabled:
          document.querySelector(".split-folder-button")?.hasAttribute("disabled") ?? null,
        page: "notices",
        viewportWidth,
        warningCount: document.querySelectorAll('.notice-list li[data-severity="warning"]').length,
      }),
      width,
    )
    if (noticeMetrics.bodyWidth > noticeMetrics.clientWidth) {
      throw new Error(
        `Notices page overflows horizontally at ${width}px: ${noticeMetrics.bodyWidth}px > ${noticeMetrics.clientWidth}px`,
      )
    }
    metrics.push(noticeMetrics)
    if (width === 1280) {
      const outputFeedback = noticePage.getByText("데스크톱 앱에서만 수정한 폴더를 열 수 있습니다.")
      const feedbackVisible = outputFeedback.waitFor({ state: "visible" })
      await noticePage.getByRole("button", { name: "소고기·돼지고기 폴더 나란히 열기" }).click()
      await feedbackVisible
      await capturePage(noticePage, `${evidenceDirectory}/output-folder-feedback-1280.png`, width)

      const feedbackCleared = outputFeedback.waitFor({ state: "detached" })
      await noticePage
        .locator("label.validation-mode-option")
        .filter({ hasText: "개별 라벨 수정" })
        .click()
      await feedbackCleared
      await noticePage.getByRole("button", { name: "개별 라벨 선택" }).waitFor()
      await capturePage(noticePage, `${evidenceDirectory}/output-feedback-reset-1280.png`, width)
      metrics.push({
        outputFeedbackVisibleAfterModeReset: await outputFeedback.isVisible(),
        page: "output-feedback-reset",
        viewportWidth: width,
      })
    }
    await noticePage.close()
  }

  const keyboardPage = await browser.newPage({ viewport: { height: 800, width: 1280 } })
  await openProductPage(keyboardPage, targetUrl, "라벨 검증")
  const settingsNavigation = keyboardPage.getByRole("button", { name: "설정" })
  for (let index = 0; index < 4; index += 1) {
    await keyboardPage.keyboard.press("Tab")
    if (await settingsNavigation.evaluate((node) => node === document.activeElement)) {
      break
    }
  }
  if (!(await settingsNavigation.evaluate((node) => node === document.activeElement))) {
    throw new Error("Tab order did not reach Settings navigation")
  }
  await keyboardPage.screenshot({
    path: `${evidenceDirectory}/navigation-focus.png`,
    timeout: screenshotTimeout,
  })
  metrics.push({
    focusedControl: await keyboardPage.evaluate(
      () => document.activeElement?.textContent?.trim() ?? null,
    ),
  })
  const bulkMode = keyboardPage.getByRole("radio", { name: /전체 라벨 수정/ })
  const individualMode = keyboardPage.getByRole("radio", { name: /개별 라벨 수정/ })
  await keyboardPage.keyboard.press("Shift+Tab")
  await keyboardPage.keyboard.press("Tab")
  await keyboardPage.keyboard.press("Tab")
  if (!(await bulkMode.evaluate((node) => node === document.activeElement))) {
    throw new Error("Tab order did not reach bulk validation mode")
  }
  await keyboardPage.keyboard.press("ArrowRight")
  if (
    !(await individualMode.isChecked()) ||
    !(await individualMode.evaluate((node) => node === document.activeElement))
  ) {
    throw new Error("ArrowRight did not move validation mode focus and selection")
  }
  await keyboardPage.getByRole("button", { name: "개별 라벨 선택" }).waitFor()
  await capturePage(keyboardPage, `${evidenceDirectory}/validation-individual-1280.png`, 1280)
  metrics.push({
    validationModeAfterArrowRight: await individualMode.getAttribute("value"),
  })
  await keyboardPage.close()

  await writeFile(
    `${evidenceDirectory}/metrics.json`,
    `${JSON.stringify(metrics, null, 2)}\n`,
    "utf8",
  )
} finally {
  await browser.close()
}
