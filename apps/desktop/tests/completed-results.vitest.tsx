import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, test, vi } from "vitest"
import type {
  DesktopSnapshot,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { FileResultList } from "../src/components/FileResultList.tsx"
import { ProductApp } from "../src/ProductApp.tsx"
import { readRendererStyles } from "./renderer-styles.ts"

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
  editedCount: 1,
  failedFiles: [],
  historySources: [{ relativePath: "돼지고기/항정살500g.lafx", source: "xlsx" }],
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
  test("shows_history_persistence_warning_in_the_visible_summary", async () => {
    const user = userEvent.setup()
    const api = createPendingApi(
      vi.fn(async () => ({
        ...completedResult,
        historyPersistenceWarning: "라벨 수정은 완료했지만 완료 내역을 저장하지 못했습니다.",
      })),
    )
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("완료 내역이 저장되지 않았습니다")
    expect(screen.getByRole("alert")).toHaveTextContent("완료 내역을 저장하지 못했습니다")
  })

  test("shows_all_excluded_runs_as_an_error_instead_of_green_success", async () => {
    const user = userEvent.setup()
    const allExcludedResult: DesktopValidationResult = {
      ...completedResult,
      editedCount: 0,
      failedFiles: [
        {
          reason: "maximum_expiry_too_close",
          relativePath: "돼지고기/냉장/앞다리살500g.lafx",
        },
      ],
      historySources: [],
      modifiedFiles: [],
      outputPath: null,
    }
    const api = createPendingApi(vi.fn(async () => allExcludedResult))
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    expect(await screen.findByRole("status", { name: "수정된 라벨 없음" })).toBeVisible()
    expect(screen.getByRole("alert")).toHaveTextContent("모든 라벨이 제외되었습니다")
    expect(screen.getByRole("alert")).toHaveTextContent("앞다리살500g.lafx")
  })

  test("shows_operator_excluded_all_run_as_no_output_instead_of_green_success", async () => {
    const user = userEvent.setup()
    const api = createPendingApi(
      vi.fn(async () => ({
        ...completedResult,
        editedCount: 0,
        failedFiles: [],
        historySources: [],
        modifiedFiles: [],
        outputPath: null,
      })),
    )
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    expect(await screen.findByRole("status", { name: "수정된 라벨 없음" })).toBeVisible()
    expect(screen.getByRole("alert")).toHaveTextContent("선택한 범위에 수정할 라벨이 없어")
  })

  test("surfaces_replacement_timing_in_the_visible_work_summary", async () => {
    const user = userEvent.setup()
    const warningResult: DesktopValidationResult = {
      ...completedResult,
      replacementList: [
        {
          daysRemaining: 92,
          historyNumber: "112345678901",
          maximumExpiry: "2026-10-30",
          message: "앞다리살(112345678901), 최대 소비기한 92일 남음",
          partName: "앞다리살",
          practicalExpiry: "2026-08-05",
          severity: "warning",
        },
      ],
    }
    const api = createPendingApi(vi.fn(async () => warningResult))
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    expect(await screen.findByRole("status", { name: "라벨 수정 완료" })).toHaveTextContent(
      "교체 확인 필요",
    )
    expect(
      screen.getByText("이력번호 교체 시점을 확인하세요").closest('[role="status"]'),
    ).toHaveTextContent("최대 소비기한 92일 남음")
  })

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
    const verifiedTerm = screen.getByText("검증 완료", { selector: "dt" })
    const processingCounts = verifiedTerm.closest("dl")
    if (processingCounts === null) throw new Error("Expected verification processing counts")
    expect(processingCounts).toHaveAttribute("aria-label", "검증 처리 수")
    expect(verifiedTerm.nextElementSibling).toHaveTextContent("1")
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
    style.textContent = await readRendererStyles()
    document.head.append(style)
    const longResult: DesktopValidationResult = {
      ...completedResult,
      editedCount: 40,
      historySources: Array.from({ length: 40 }, (_, index) => ({
        relativePath: `돼지고기/긴결과목록-${index + 1}500g.lafx`,
        source: "xlsx" as const,
      })),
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

  test("folds_labels_that_failed_for_the_same_reason_into_one_row", async () => {
    // Given
    const user = userEvent.setup()
    render(
      <FileResultList
        failedFiles={[
          { reason: "label_not_registered", relativePath: "소고기/새라벨1.lafx" },
          { reason: "label_not_registered", relativePath: "소고기/새라벨2.lafx" },
          { reason: "label_not_registered", relativePath: "소고기/새라벨3.lafx" },
          { reason: "label_read_only", relativePath: "돼지고기/읽기전용.lafx" },
        ]}
        historySources={[]}
        modifiedFiles={[]}
      />,
    )
    // Then: one row names the reason and count; the single failure keeps its own row
    const group = screen.getByText(/처음 등록한 뒤 새로 넣은 라벨이라/)
    expect(group.closest("summary")).toHaveTextContent("· 3개")
    expect(screen.getAllByText(/처음 등록한 뒤 새로 넣은 라벨이라/)).toHaveLength(1)
    expect(screen.getByText("소고기/새라벨1.lafx")).not.toBeVisible()
    expect(screen.getByText("돼지고기/읽기전용.lafx")).toBeVisible()
    // When
    await user.click(group)
    // Then
    for (const path of ["소고기/새라벨1.lafx", "소고기/새라벨2.lafx", "소고기/새라벨3.lafx"])
      expect(screen.getByText(path)).toBeVisible()
  })

  test("names_mtrace_for_unregistered_domestic_history", async () => {
    const user = userEvent.setup()
    const api = createPendingApi(
      vi.fn(async () => ({
        ...completedResult,
        editedCount: 0,
        failedFiles: [
          {
            provider: "mtrace_domestic" as const,
            reason: "history_number_not_registered" as const,
            relativePath: "돼지고기/냉장/앞다리살500g.lafx",
          },
        ],
        historySources: [],
        modifiedFiles: [],
        outputPath: null,
      })),
    )
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    await user.click(await screen.findByRole("button", { name: "상세 보기" }))

    expect(screen.getByText("Mtrace에 등록되지 않은 이력번호입니다")).toBeVisible()
  })

  test("persists_completion_history_and_clears_only_after_warning_confirmation", async () => {
    const user = userEvent.setup()
    const entry = {
      archivedPath: null,
      completedAt: "2026-08-28T12:00:00.000Z",
      id: "11111111-1111-4111-8111-111111111111",
      mode: "bulk" as const,
      result: completedResult,
    }
    const snapshotWithHistory: DesktopSnapshot = {
      ...configuredSnapshot,
      completionHistory: [entry],
    }
    const clearCompletionHistory = vi.fn(async () => ({
      ...snapshotWithHistory,
      completionHistory: [],
    }))
    const api: KindMeatDesktopApi = {
      ...createPendingApi(vi.fn(async () => completedResult)),
      clearCompletionHistory,
      getSnapshot: async () => snapshotWithHistory,
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    expect(await screen.findByRole("heading", { name: "완료 내역" })).toBeVisible()
    expect(screen.getByText("총 1건")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "완료 내역 초기화" }))

    const dialog = screen.getByRole("dialog", { name: "완료 내역을 모두 삭제할까요?" })
    expect(within(dialog).getByRole("button", { name: "취소" })).toHaveFocus()
    expect(within(dialog).getByText(/생성된 라벨 파일.*삭제되지 않습니다/u)).toBeVisible()
    await user.click(within(dialog).getByRole("button", { name: "취소" }))
    expect(clearCompletionHistory).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "완료 내역 초기화" }))
    await user.click(screen.getByRole("button", { name: "완료 내역 모두 삭제" }))
    expect(clearCompletionHistory).toHaveBeenCalledOnce()
    expect(await screen.findByText("저장된 완료 내역이 없습니다.")).toBeVisible()
  })

  test("reports_history_clear_failure_without_losing_the_visible_history", async () => {
    const user = userEvent.setup()
    const snapshotWithHistory: DesktopSnapshot = {
      ...configuredSnapshot,
      completionHistory: [
        {
          archivedPath: null,
          completedAt: "2026-08-28T12:00:00.000Z",
          id: "11111111-1111-4111-8111-111111111111",
          mode: "bulk",
          result: completedResult,
        },
      ],
    }
    const api: KindMeatDesktopApi = {
      ...createPendingApi(vi.fn(async () => completedResult)),
      clearCompletionHistory: vi.fn(async () => {
        throw new Error("validation in progress")
      }),
      getSnapshot: async () => snapshotWithHistory,
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    expect(await screen.findByText("총 1건")).toBeVisible()

    await user.click(screen.getByRole("button", { name: "완료 내역 초기화" }))
    await user.click(screen.getByRole("button", { name: "완료 내역 모두 삭제" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("완료 내역을 초기화하지 못했습니다")
    expect(screen.getByText("총 1건")).toBeVisible()
  })
})
