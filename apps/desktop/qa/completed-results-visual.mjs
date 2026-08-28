import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { chromium } from "@playwright/test"

const targetUrl = process.argv[2]
const evidenceDirectory = process.argv[3]

if (targetUrl === undefined || evidenceDirectory === undefined) {
  throw new Error("Usage: completed-results-visual.mjs <url> <evidence-directory>")
}

await mkdir(evidenceDirectory, { recursive: true })

const snapshot = {
  connection: { kind: "connected" },
  settings: {
    archiveDirectory: "C:\\KindMeat\\Archive",
    inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
    labelFolder: "C:\\KindMeat\\Labels",
    meatWatchSystemId: "qa2000",
    openAtLogin: false,
    outputDirectory: "C:\\KindMeat\\Output",
  },
}
const completedResult = {
  archivedCount: 0,
  editedCount: 40,
  failedFiles: [
    {
      reason: "history_lookup_failed",
      relativePath: "돼지고기/조회실패500g.lafx",
    },
  ],
  kind: "completed",
  historySources: Array.from({ length: 40 }, (_, index) => ({
    relativePath: `돼지고기/긴결과목록-${index + 1}500g.lafx`,
    source: "xlsx",
  })),
  modifiedFiles: Array.from(
    { length: 40 },
    (_, index) => `돼지고기/긴결과목록-${index + 1}500g.lafx`,
  ),
  outputPath: "C:\\KindMeat\\Output\\이력번호(라벨지)_26.09.01",
  replacementList: [],
}

const browser = await chromium.launch({ headless: true })
const actionLog = []
const metrics = []

try {
  for (const width of [375, 768, 1280]) {
    const page = await browser.newPage({ viewport: { height: 800, width } })
    await page.addInitScript(
      ({ completedResult, snapshot }) => {
        let finishValidation
        const runValidation = () =>
          new Promise((resolve) => {
            finishValidation = resolve
          })
        Object.defineProperty(window, "kindMeatDesktop", {
          configurable: true,
          value: {
            chooseArchiveDirectory: async () => null,
            chooseExcludedLabels: async () => [],
            chooseIndividualLabel: async () => null,
            chooseInventoryWorkbook: async () => null,
            chooseLabelFolder: async () => null,
            chooseOutputDirectory: async () => null,
            getConnection: async () => ({ kind: "connected" }),
            getSnapshot: async () => snapshot,
            listLabelFiles: async () => ({
              kind: "loaded",
              labelFolder: snapshot.settings.labelFolder,
              relativePaths: ["돼지고기/항정살500g.lafx"],
            }),
            openSplitLabelFolders: async () => ({ kind: "opened" }),
            runValidation,
            saveSettings: async () => snapshot,
          },
        })
        Object.defineProperty(window, "__completeValidation", {
          configurable: true,
          value: () => finishValidation?.(completedResult),
        })
      },
      { completedResult, snapshot },
    )

    await page.goto(targetUrl, { timeout: 60_000, waitUntil: "domcontentloaded" })
    await page.getByRole("heading", { level: 1, name: "전체 라벨 수정" }).waitFor()
    await page.getByRole("button", { name: "라벨 검증 및 수정" }).click()
    await page.getByRole("button", { name: "검증 중입니다" }).waitFor()
    const pendingRegionCount = await page.getByRole("region", { name: "이번 작업 결과" }).count()
    if (pendingRegionCount !== 1) {
      throw new Error(`Always-visible summary was missing while pending at ${width}px`)
    }
    await page.screenshot({
      path: path.join(evidenceDirectory, `pending-${width}.png`),
      timeout: 60_000,
    })
    actionLog.push({
      action: "click 라벨 검증 및 수정",
      observable: "빈 작업 요약 표시 + 검증 중입니다",
      pass: true,
      viewport: `${width}x800`,
    })

    await page.evaluate(() => window.__completeValidation())
    const region = page.getByRole("region", { name: "이번 작업 결과" })
    await region.waitFor()
    await page.getByRole("status", { name: "라벨 수정 완료" }).waitFor()
    const hiddenDetailCount = await page
      .getByRole("heading", { name: "이번 작업 파일 내역" })
      .count()
    const connectedCopyCount = await page.getByText("이력 조회 준비됨").count()
    const measurement = await region.evaluate((element) => {
      const workbench = document.querySelector(".validation-workbench")
      const layout = document.querySelector(".validation-page-layout")
      const workbenchHeader = document.querySelector(".validation-workbench-header")
      const action = document.querySelector(".validation-action")
      const bounds = element.getBoundingClientRect()
      const computed = getComputedStyle(element)
      return {
        actionBorderTopWidth:
          action === null ? null : Number.parseFloat(getComputedStyle(action).borderTopWidth),
        bodyScrollWidth: document.body.scrollWidth,
        clientHeight: element.clientHeight,
        containedByWorkbench: workbench?.contains(element) ?? false,
        documentClientWidth: document.documentElement.clientWidth,
        height: bounds.height,
        layoutColumnCount:
          layout === null
            ? null
            : getComputedStyle(layout).gridTemplateColumns.trim().split(/\s+/u).length,
        layoutChildCount: layout?.children.length ?? null,
        overflowY: computed.overflowY,
        scrollHeight: element.scrollHeight,
        viewportHeight: window.innerHeight,
        workbenchHeaderBorderBottomWidth:
          workbenchHeader === null
            ? null
            : Number.parseFloat(getComputedStyle(workbenchHeader).borderBottomWidth),
      }
    })
    if (
      measurement.overflowY === "auto" ||
      !measurement.containedByWorkbench ||
      measurement.layoutColumnCount !== 1 ||
      measurement.layoutChildCount !== 1 ||
      measurement.actionBorderTopWidth !== 0 ||
      measurement.workbenchHeaderBorderBottomWidth !== 1 ||
      hiddenDetailCount !== 0 ||
      connectedCopyCount !== 0 ||
      measurement.bodyScrollWidth > measurement.documentClientWidth
    ) {
      throw new Error(
        `Completed result contract failed at ${width}px: ${JSON.stringify(measurement)}`,
      )
    }
    await page.screenshot({
      path: path.join(evidenceDirectory, `completed-${width}.png`),
      timeout: 60_000,
    })
    await page.getByRole("button", { name: "상세 보기" }).click()
    const dialog = page.getByRole("dialog", { name: "이번 작업 상세 내역" })
    await dialog.waitFor()
    const detailMeasurement = await dialog.evaluate((element) => {
      const content = element.querySelector(".result-details-content")
      return {
        bodyScrollWidth: document.body.scrollWidth,
        contentOverflowY: content === null ? null : getComputedStyle(content).overflowY,
        documentClientWidth: document.documentElement.clientWidth,
        koreanFailureVisible: element.textContent?.includes("외부 이력 조회에 실패") ?? false,
        open: element instanceof HTMLDialogElement && element.open,
      }
    })
    if (
      !detailMeasurement.open ||
      detailMeasurement.contentOverflowY !== "auto" ||
      !detailMeasurement.koreanFailureVisible ||
      detailMeasurement.bodyScrollWidth > detailMeasurement.documentClientWidth
    ) {
      throw new Error(
        `Details dialog contract failed at ${width}px: ${JSON.stringify(detailMeasurement)}`,
      )
    }
    metrics.push({ viewportWidth: width, ...measurement, details: detailMeasurement })
    await page.screenshot({
      path: path.join(evidenceDirectory, `details-${width}.png`),
      timeout: 60_000,
    })
    await dialog.getByRole("button", { name: "닫기" }).click()
    await dialog.waitFor({ state: "hidden" })
    await page.evaluate(() => {
      document.documentElement.scrollTop = document.documentElement.scrollHeight
    })
    await page.screenshot({
      path: path.join(evidenceDirectory, `completed-${width}-scrolled.png`),
      timeout: 60_000,
    })
    actionLog.push({
      action: "resolve validation",
      observable:
        "single full-width workbench, one divider, inline summary, 수정 완료 status, no connected banner",
      pass: true,
      viewport: `${width}x800`,
    })
    actionLog.push({
      action: "click 상세 보기, inspect dialog, click 닫기",
      observable: "file details hidden inline and visible only in scrollable accessible dialog",
      pass: true,
      viewport: `${width}x800`,
    })
    await page.close()
  }

  await Promise.all([
    writeFile(
      path.join(evidenceDirectory, "metrics.json"),
      `${JSON.stringify(metrics, null, 2)}\n`,
      "utf8",
    ),
    writeFile(
      path.join(evidenceDirectory, "action-log.json"),
      `${JSON.stringify(actionLog, null, 2)}\n`,
      "utf8",
    ),
  ])
} finally {
  await browser.close()
}
