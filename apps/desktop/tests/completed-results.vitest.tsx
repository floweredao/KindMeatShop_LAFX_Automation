import { readFile } from "node:fs/promises"
import { render, screen, waitFor, within } from "@testing-library/react"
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
    const results = await screen.findByRole("region", { name: "이번 작업 결과" })
    const workbench = screen
      .getByRole("heading", { name: "수정 범위와 준비 상태" })
      .closest<HTMLElement>(".validation-workbench")
    if (workbench === null) throw new Error("Expected validation workbench")
    expect(
      workbench.compareDocumentPosition(results) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await waitFor(() => {
      expect(
        within(screen.getByRole("region", { name: "이번 작업 결과" })).getByRole("heading", {
          name: "이번 작업 파일 내역",
        }),
      ).toBeVisible()
    })
  })

  test("uses_page_scrolling_instead_of_a_bounded_result_scrollbar", async () => {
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

      // Then
      const computed = getComputedStyle(results)
      expect(computed.maxHeight).toBe("none")
      expect(computed.overflowY).not.toBe("auto")
      expect(within(results).getByText("돼지고기/긴결과목록-40500g.lafx")).toBeVisible()
    } finally {
      style.remove()
    }
  })
})
