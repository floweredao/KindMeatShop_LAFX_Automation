import { mkdir, writeFile } from "node:fs/promises"
import { chromium } from "@playwright/test"

const targetUrl = process.argv[2]
const evidenceDirectory = process.argv[3]

if (targetUrl === undefined || evidenceDirectory === undefined) {
  throw new Error("Usage: capture-responsive.mjs <url> <evidence-directory>")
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

async function screenshotAround(page, locator, path) {
  await locator.scrollIntoViewIfNeeded()
  const box = await locator.boundingBox()
  if (box === null) {
    throw new Error(`Could not capture ${path}: element has no bounding box`)
  }
  const padding = 8
  await page.screenshot({
    clip: {
      height: box.height + padding * 2,
      width: box.width + padding * 2,
      x: Math.max(0, box.x - padding),
      y: Math.max(0, box.y - padding),
    },
    path,
    timeout: screenshotTimeout,
  })
}

async function focusWithKeyboard(page, locator) {
  await locator.focus()
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Tab")
}

try {
  for (const width of [375, 768, 1280]) {
    const page = await browser.newPage({ viewport: { height: 800, width } })
    await page.goto(targetUrl, { timeout: 60_000, waitUntil: "domcontentloaded" })
    await page.getByRole("heading", { level: 1, name: "프리미티브 쇼케이스" }).waitFor()
    await page.screenshot({
      fullPage: true,
      path: `${evidenceDirectory}/showcase-${width}-top.png`,
      timeout: screenshotTimeout,
    })
    const mainContent = page.locator(".main-content")
    if (width < 601) {
      for (const [name, fraction] of [
        ["tile-1", 0],
        ["tile-2", 0.25],
        ["tile-3", 0.5],
        ["tile-4", 0.75],
        ["tile-5", 1],
      ]) {
        await page.evaluate((scrollFraction) => {
          window.scrollTo(
            0,
            (document.documentElement.scrollHeight - window.innerHeight) * scrollFraction,
          )
        }, fraction)
        await page.screenshot({
          path: `${evidenceDirectory}/showcase-${width}-${name}.png`,
          timeout: screenshotTimeout,
        })
      }
    } else {
      for (const [name, fraction] of [
        ["middle-1", 0.33],
        ["middle-2", 0.66],
        ["bottom", 1],
      ]) {
        await mainContent.evaluate((element, scrollFraction) => {
          element.scrollTop = (element.scrollHeight - element.clientHeight) * scrollFraction
        }, fraction)
        await page.screenshot({
          path: `${evidenceDirectory}/showcase-${width}-${name}.png`,
          timeout: screenshotTimeout,
        })
      }
    }
    metrics.push(
      await page.evaluate(
        (viewportWidth) => ({
          bodyWidth: document.body.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          h1: document.querySelector("h1")?.textContent ?? null,
          mainClientHeight: document.querySelector(".main-content")?.clientHeight ?? null,
          mainScrollHeight: document.querySelector(".main-content")?.scrollHeight ?? null,
          scrollHeight: document.documentElement.scrollHeight,
          title: document.title,
          viewportWidth,
        }),
        width,
      ),
    )
    await page.close()
  }

  const interactionPage = await browser.newPage({ viewport: { height: 800, width: 1280 } })
  await interactionPage.goto(targetUrl, { timeout: 60_000, waitUntil: "domcontentloaded" })
  await interactionPage.getByRole("heading", { level: 1, name: "프리미티브 쇼케이스" }).waitFor()
  const idleAction = interactionPage.locator(".transition-action-example .primary-action")
  await screenshotAround(interactionPage, idleAction, `${evidenceDirectory}/action-rest.png`)
  await idleAction.hover()
  await screenshotAround(interactionPage, idleAction, `${evidenceDirectory}/action-hover.png`)
  await interactionPage.mouse.down()
  await screenshotAround(interactionPage, idleAction, `${evidenceDirectory}/action-pressed.png`)
  await interactionPage.mouse.move(0, 0)
  await interactionPage.mouse.up()
  await focusWithKeyboard(interactionPage, idleAction)
  await screenshotAround(interactionPage, idleAction, `${evidenceDirectory}/action-focus.png`)
  const successAction = interactionPage.locator(
    '.showcase-row > .primary-action[data-state="success"]',
  )
  await screenshotAround(interactionPage, successAction, `${evidenceDirectory}/action-success.png`)
  metrics.push({
    actionStateAnimation: await successAction.locator(".action-label").evaluate((element) => {
      const styles = window.getComputedStyle(element)
      return {
        animationDuration: styles.animationDuration,
        animationName: styles.animationName,
      }
    }),
  })
  const transitionAction = interactionPage.locator(".transition-action-example .primary-action")
  await screenshotAround(
    interactionPage,
    transitionAction,
    `${evidenceDirectory}/action-transition-idle.png`,
  )
  await transitionAction.click()
  await screenshotAround(
    interactionPage,
    transitionAction,
    `${evidenceDirectory}/action-transition-loading.png`,
  )
  await interactionPage
    .locator('.transition-action-example .primary-action[data-state="success"]')
    .waitFor()
  await screenshotAround(
    interactionPage,
    transitionAction,
    `${evidenceDirectory}/action-transition-success.png`,
  )
  const firstTransitionOutcome = await transitionAction.getAttribute("data-state")
  await transitionAction.click()
  await interactionPage
    .locator('.transition-action-example .primary-action[data-state="error"]')
    .waitFor()
  await screenshotAround(
    interactionPage,
    transitionAction,
    `${evidenceDirectory}/action-transition-error.png`,
  )
  metrics.push({
    liveActionTransition: {
      firstOutcome: firstTransitionOutcome,
      secondOutcome: await transitionAction.getAttribute("data-state"),
    },
  })
  const validationNav = interactionPage.getByRole("button", { exact: true, name: "검증" })
  await validationNav.hover()
  await screenshotAround(interactionPage, validationNav, `${evidenceDirectory}/nav-hover.png`)
  await focusWithKeyboard(interactionPage, validationNav)
  await screenshotAround(interactionPage, validationNav, `${evidenceDirectory}/nav-focus.png`)
  await screenshotAround(
    interactionPage,
    interactionPage.getByRole("button", { name: "설정" }),
    `${evidenceDirectory}/nav-disabled.png`,
  )
  const outputFieldButton = interactionPage
    .locator(".file-setting-field")
    .filter({ hasText: "출력 폴더" })
    .getByRole("button")
  await focusWithKeyboard(interactionPage, outputFieldButton)
  await screenshotAround(
    interactionPage,
    outputFieldButton.locator(".."),
    `${evidenceDirectory}/file-field-focus.png`,
  )
  const noticeRow = interactionPage.locator(".notice-list li").first()
  await screenshotAround(interactionPage, noticeRow, `${evidenceDirectory}/notice-row.png`)
  await interactionPage.getByRole("button", { name: "확인 대화상자 열기" }).click()
  await interactionPage.locator(".dialog-preview").waitFor({ state: "visible" })
  await interactionPage.screenshot({
    path: `${evidenceDirectory}/dialog-confirm.png`,
    timeout: screenshotTimeout,
  })
  await interactionPage.keyboard.press("Escape")
  await interactionPage.waitForFunction(
    () => !document.querySelector(".dialog-preview")?.hasAttribute("open"),
  )
  metrics.push({
    confirmDialogOpenAfterEscape: await interactionPage
      .locator(".dialog-preview")
      .evaluate((element) => element.hasAttribute("open")),
  })
  await interactionPage.getByRole("button", { name: "금지 경고 열기" }).click()
  await interactionPage.locator(".dialog-preview").waitFor({ state: "visible" })
  await interactionPage.screenshot({
    path: `${evidenceDirectory}/dialog-destructive.png`,
    timeout: screenshotTimeout,
  })
  await interactionPage.keyboard.press("Escape")
  await interactionPage.getByRole("button", { name: "알림 닫기" }).first().click()
  await interactionPage.locator(".toast-stack").screenshot({
    path: `${evidenceDirectory}/toast-dismissed.png`,
    timeout: screenshotTimeout,
  })
  metrics.push({
    toastDismissedAnnouncement: await interactionPage.getByText("알림을 닫았습니다").textContent(),
  })
  await interactionPage.close()

  const reducedMotionPage = await browser.newPage({
    reducedMotion: "reduce",
    viewport: { height: 800, width: 1280 },
  })
  await reducedMotionPage.goto(targetUrl, {
    timeout: 60_000,
    waitUntil: "domcontentloaded",
  })
  await reducedMotionPage.getByRole("heading", { level: 1, name: "프리미티브 쇼케이스" }).waitFor()
  const loadingAction = reducedMotionPage.locator('.primary-action[data-state="loading"]')
  await screenshotAround(
    reducedMotionPage,
    loadingAction,
    `${evidenceDirectory}/action-loading-reduced-motion.png`,
  )
  metrics.push({
    reducedMotionAnimation: await loadingAction.locator(".spin").evaluate((element) => {
      const styles = window.getComputedStyle(element)
      return {
        animationDuration: styles.animationDuration,
        animationName: styles.animationName,
      }
    }),
  })
  const reducedMotionIdleAction = reducedMotionPage
    .locator('.primary-action[data-state="idle"]')
    .first()
  await reducedMotionIdleAction.hover()
  await reducedMotionPage.mouse.down()
  await screenshotAround(
    reducedMotionPage,
    reducedMotionIdleAction,
    `${evidenceDirectory}/action-pressed-reduced-motion.png`,
  )
  metrics.push({
    reducedMotionPressedTransform: await reducedMotionIdleAction.evaluate(
      (element) => window.getComputedStyle(element).transform,
    ),
  })
  await reducedMotionPage.mouse.up()
  await reducedMotionPage.close()
} finally {
  await browser.close()
}

await writeFile(
  `${evidenceDirectory}/metrics.json`,
  `${JSON.stringify(metrics, null, 2)}\n`,
  "utf8",
)
