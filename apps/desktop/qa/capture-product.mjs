import { mkdir, writeFile } from "node:fs/promises"
import { chromium } from "@playwright/test"

const targetUrl = process.argv[2]
const evidenceDirectory = process.argv[3]

if (targetUrl === undefined || evidenceDirectory === undefined) {
  throw new Error("Usage: capture-product.mjs <url> <evidence-directory>")
}

await mkdir(evidenceDirectory, { recursive: true })

const browser = await chromium.launch({ channel: "chrome", headless: true })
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

try {
  for (const width of [375, 768, 1280, 1600]) {
    const validationPage = await browser.newPage({ viewport: { height: 800, width } })
    await openProductPage(validationPage, targetUrl, "라벨 검증")
    await validationPage.getByRole("heading", { name: "이번 파일 작업 내역" }).waitFor()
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

    metrics.push(
      await validationPage.evaluate((viewportWidth) => {
        const action = document.querySelector(".primary-action")
        const main = document.querySelector(".main-content")
        return {
          actionDisabled: action?.hasAttribute("disabled") ?? null,
          bodyWidth: document.body.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          expiredCount: document.querySelectorAll('.notice-list li[data-severity="expired"]')
            .length,
          mainClientHeight: main?.clientHeight ?? null,
          mainScrollHeight: main?.scrollHeight ?? null,
          page: "validation",
          viewportWidth,
          warningCount: document.querySelectorAll('.notice-list li[data-severity="warning"]')
            .length,
        }
      }, width),
    )

    await validationPage.getByRole("button", { name: "설정" }).click()
    await validationPage.getByRole("heading", { level: 1, name: "설정" }).waitFor()
    const focusAfterNavigation = await validationPage.evaluate(
      () => document.activeElement?.id ?? null,
    )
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
    metrics.push(
      await validationPage.evaluate(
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
      ),
    )
    await validationPage.close()

    const noticeUrl = new URL(targetUrl)
    noticeUrl.searchParams.set("scenario", "notices")
    const noticePage = await browser.newPage({ viewport: { height: 800, width } })
    await openProductPage(noticePage, noticeUrl.toString(), "라벨 검증")
    await noticePage.getByText("한우 등심(803003009023), 최대 소비기한 2일 지남").waitFor()
    await capturePage(noticePage, `${evidenceDirectory}/notices-${width}.png`, width)
    if (width >= 601) {
      await noticePage.locator(".main-content").evaluate((element) => {
        element.scrollTop = element.scrollHeight
      })
      await capturePage(noticePage, `${evidenceDirectory}/notices-${width}-bottom.png`, width)
    }
    metrics.push(
      await noticePage.evaluate(
        (viewportWidth) => ({
          bodyWidth: document.body.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          expiredCount: document.querySelectorAll('.notice-list li[data-severity="expired"]')
            .length,
          page: "notices",
          viewportWidth,
          warningCount: document.querySelectorAll('.notice-list li[data-severity="warning"]')
            .length,
        }),
        width,
      ),
    )
    await noticePage.close()
  }

  const keyboardPage = await browser.newPage({ viewport: { height: 800, width: 1280 } })
  await openProductPage(keyboardPage, targetUrl, "라벨 검증")
  await keyboardPage.keyboard.press("Tab")
  await keyboardPage.keyboard.press("Tab")
  await keyboardPage.getByRole("button", { name: "설정" }).focus()
  await keyboardPage.screenshot({
    path: `${evidenceDirectory}/navigation-focus.png`,
    timeout: screenshotTimeout,
  })
  metrics.push({
    focusedControl: await keyboardPage.evaluate(
      () => document.activeElement?.textContent?.trim() ?? null,
    ),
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
