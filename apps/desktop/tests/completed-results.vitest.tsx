import { readFile } from "node:fs/promises"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, test, vi } from "vitest"
import type {
  DesktopSnapshot,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { ProductApp } from "../src/ProductApp.tsx"

const configuredSnapshot: DesktopSnapshot = {
  connection: { kind: "connected" },
  settings: {
    archiveDirectory: "C:\\KindMeat\\Archive",
    inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
    labelFolder: "C:\\KindMeat\\Labels",
    meatWatchSystemId: "shop2000",
    openAtLogin: false,
    outputDirectory: "C:\\KindMeat\\Output",
  },
}

const completedResult: DesktopValidationResult = {
  archivedCount: 0,
  dateOnlyLabels: [],
  editedCount: 1,
  failedFiles: [],
  kind: "completed",
  modifiedFiles: ["돼지고기/항정살500g.lafx"],
  outputPath: "C:\\KindMeat\\Output\\이력번호(라벨지)_26.09.01",
  replacementList: [],
}

function createPendingApi(runValidation: KindMeatDesktopApi["runValidation"]): KindMeatDesktopApi {
  return {
    chooseArchiveDirectory: async () => null,
    chooseExcludedLabels: async () => [],
    chooseIndividualLabel: async () => null,
    chooseInventoryWorkbook: async () => null,
    chooseLabelFolder: async () => null,
    chooseOutputDirectory: async () => null,
    getConnection: async () => ({ kind: "connected" }),
    getSnapshot: async () => configuredSnapshot,
    listLabelFiles: async () => ({
      kind: "loaded",
      labelFolder: configuredSnapshot.settings.labelFolder,
      relativePaths: ["돼지고기/항정살500g.lafx"],
    }),
    openSplitLabelFolders: async () => ({ kind: "opened" }),
    runValidation,
    saveSettings: async () => configuredSnapshot,
  }
}

describe("completed work results", () => {
  test("keeps_the_work_summary_visible_and_fills_results_after_validation", async () => {
    // Given
    const user = userEvent.setup()
    let finishValidation: ((result: DesktopValidationResult) => void) | undefined
    const api = createPendingApi(
      vi.fn(
        async () =>
          new Promise<DesktopValidationResult>((resolve) => {
            finishValidation = resolve
          }),
      ),
    )
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    // When
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    // Then
    expect(screen.getByRole("heading", { name: "이번 작업 요약" })).toBeVisible()
    expect(screen.getByRole("region", { name: "이번 작업 결과" })).toBeVisible()

    finishValidation?.(completedResult)
    await screen.findByRole("button", { name: "상세 보기" })
    const completedResults = screen.getByRole("region", { name: "이번 작업 결과" })
    const workbench = screen
      .getByRole("heading", { name: "수정 범위와 준비 상태" })
      .closest<HTMLElement>(".validation-workbench")
    if (workbench === null) throw new Error("Expected validation workbench")
    expect(workbench).toContainElement(completedResults)
    await user.click(screen.getByRole("button", { name: "상세 보기" }))
    expect(screen.getByRole("heading", { name: "이번 작업 파일 내역" })).toBeVisible()
  })

  test("keeps long file results inside the scrollable details dialog", async () => {
    // Given
    const user = userEvent.setup()
    const style = document.createElement("style")
    style.textContent = await readFile("apps/desktop/src/styles/product.css", "utf8")
    document.head.append(style)
    const longResult: DesktopValidationResult = {
      ...completedResult,
      editedCount: 40,
      modifiedFiles: Array.from(
        { length: 40 },
        (_, index) => `돼지고기/긴결과목록-${index + 1}500g.lafx`,
      ),
    }
    const api = createPendingApi(vi.fn(async () => longResult))
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })

    try {
      render(<ProductApp />)
      await screen.findByRole("heading", { name: "전체 라벨 수정" })

      // When
      await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
      const results = await screen.findByRole("region", { name: "이번 작업 결과" })
      await user.click(within(results).getByRole("button", { name: "상세 보기" }))

      // Then
      const dialog = screen.getByRole("dialog", { name: "이번 작업 상세 내역" })
      const content = dialog.querySelector<HTMLElement>(".result-details-content")
      if (content === null) throw new Error("Expected details dialog content")
      expect(getComputedStyle(content).overflowY).toBe("auto")
      expect(within(results).getByText("돼지고기/긴결과목록-40500g.lafx")).toBeVisible()
    } finally {
      style.remove()
    }
  })

  test("opens completed file details only from the details dialog", async () => {
    const user = userEvent.setup()
    const api = createPendingApi(vi.fn(async () => completedResult))
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    expect(await screen.findByRole("heading", { name: "이번 작업 요약" })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "이번 작업 파일 내역" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "상세 보기" }))
    const dialog = screen.getByRole("dialog", { name: "이번 작업 상세 내역" })
    expect(within(dialog).getByRole("heading", { name: "이번 작업 파일 내역" })).toBeVisible()
    expect(within(dialog).getByText("돼지고기/항정살500g.lafx")).toBeVisible()

    await user.click(within(dialog).getByRole("button", { name: "닫기" }))
    expect(dialog).not.toBeVisible()
  })
})
