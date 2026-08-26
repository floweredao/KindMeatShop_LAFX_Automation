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
  dateOnlyLabels: [],
  editedCount: 40,
  failedFiles: [
    {
      reason: "history_lookup_failed",
      relativePath: "돼지고기/조회실패500g.lafx",
    },
  ],
  kind: "completed",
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
    await page.getByRole("heading", { level: 1, name: "라벨 검증" }).waitFor()
    await page.getByRole("button", { name: "라벨 검증 및 수정" }).click()
    await page.getByRole("button", { name: "검증 중입니다" }).waitFor()
    const pendingRegionCount = await page.getByRole("region", { name: "이번 작업 결과" }).count()
    if (pendingRegionCount !== 0) {
      throw new Error(`Completed results appeared while pending at ${width}px`)
    }
    await page.screenshot({
      path: path.join(evidenceDirectory, `pending-${width}.png`),
      timeout: 60_000,
    })
    actionLog.push({
      action: "click 라벨 검증 및 수정",
      observable: "결과 영역 없음 + 검증 중입니다",
      pass: true,
      viewport: `${width}x800`,
    })

    await page.evaluate(() => window.__completeValidation())
    const region = page.getByRole("region", { name: "이번 작업 결과" })
    await region.waitFor()
    const measurement = await region.evaluate((element) => {
      const workbench = document.querySelector(".validation-workbench")
      const bounds = element.getBoundingClientRect()
      const computed = getComputedStyle(element)
      return {
        bodyScrollWidth: document.body.scrollWidth,
        clientHeight: element.clientHeight,
        documentClientWidth: document.documentElement.clientWidth,
        height: bounds.height,
        koreanFailureVisible: element.textContent?.includes("외부 이력 조회에 실패") ?? false,
        maxHeight: computed.maxHeight,
        overflowY: computed.overflowY,
        precedesWorkbench:
          workbench !== null &&
          Boolean(element.compareDocumentPosition(workbench) & Node.DOCUMENT_POSITION_FOLLOWING),
        scrollHeight: element.scrollHeight,
        viewportHeight: window.innerHeight,
      }
    })
    if (
      measurement.height > measurement.viewportHeight / 2 + 1 ||
      measurement.overflowY !== "auto" ||
      measurement.scrollHeight <= measurement.clientHeight ||
      !measurement.precedesWorkbench ||
      !measurement.koreanFailureVisible ||
      measurement.bodyScrollWidth > measurement.documentClientWidth
    ) {
      throw new Error(
        `Completed result contract failed at ${width}px: ${JSON.stringify(measurement)}`,
      )
    }
    metrics.push({ viewportWidth: width, ...measurement })
    await page.screenshot({
      path: path.join(evidenceDirectory, `completed-${width}.png`),
      timeout: 60_000,
    })
    await region.evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await page.screenshot({
      path: path.join(evidenceDirectory, `completed-${width}-scrolled.png`),
      timeout: 60_000,
    })
    actionLog.push({
      action: "resolve validation and scroll completed results",
      observable: `top result region <= 400px, overflow auto, long list scrolls`,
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
