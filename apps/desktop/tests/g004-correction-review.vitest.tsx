import { readFile } from "node:fs/promises"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, type Mock, test, vi } from "vitest"
import type {
  DesktopSnapshot,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { ProductApp } from "../src/ProductApp.tsx"

const snapshot: DesktopSnapshot = {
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
  archivedCount: 1,
  editedCount: 4,
  failedFiles: [{ reason: "invalid_source", relativePath: "돼지고기/수정제외.lafx" }],
  historySources: [
    { relativePath: "소고기/XLSX확인.lafx", source: "xlsx" },
    { relativePath: "돼지고기/앱정정.lafx", source: "adoption" },
    { relativePath: "돼지고기/외부수정.lafx", source: "external" },
    { relativePath: "냉장/라벨번호.lafx", source: "embedded" },
  ],
  kind: "completed",
  modifiedFiles: [
    "소고기/XLSX확인.lafx",
    "돼지고기/앱정정.lafx",
    "돼지고기/외부수정.lafx",
    "냉장/라벨번호.lafx",
  ],
  outputPath: "C:\\KindMeat\\Output\\이력번호(라벨지)_26.09.01",
  replacementList: [],
}

const firstToken = {
  candidateHistories: { current: "912009700435", xlsx: "915047900063" },
  currentContentSha256: "a".repeat(64),
  productMappingKey: "수입 돼지고기|수입삼겹살|독일",
  reason: "novel_external_conflict" as const,
  relativePath: "돼지고기/수입삼겹살500g.lafx",
  workspaceId: "b".repeat(32),
}

const secondToken = {
  candidateHistories: { current: "917090000815", xlsx: null },
  currentContentSha256: "c".repeat(64),
  productMappingKey: "국내 돼지고기|목살|국내산",
  reason: "adoption_scope_changed" as const,
  relativePath: "돼지고기/목살500g.lafx",
  workspaceId: "d".repeat(32),
}

const reviewRequired: DesktopValidationResult = {
  items: [
    {
      candidateHistories: firstToken.candidateHistories,
      productMappingKey: firstToken.productMappingKey,
      reason: firstToken.reason,
      relativePath: firstToken.relativePath,
      token: firstToken,
    },
    {
      candidateHistories: secondToken.candidateHistories,
      productMappingKey: secondToken.productMappingKey,
      reason: secondToken.reason,
      relativePath: secondToken.relativePath,
      token: secondToken,
    },
  ],
  kind: "history_review_required",
  message: "이력번호 선택이 필요합니다.",
  reason: "history_review_required",
}

type TestDesktopApi = KindMeatDesktopApi & {
  readonly acceptHistoryReviews: Mock<NonNullable<KindMeatDesktopApi["acceptHistoryReviews"]>>
}

function createApi(runValidation: KindMeatDesktopApi["runValidation"]): TestDesktopApi {
  return {
    acceptHistoryReviews: vi.fn(async () => ({
      acceptedRelativePaths: [firstToken.relativePath, secondToken.relativePath],
      kind: "accepted" as const,
    })),
    chooseArchiveDirectory: vi.fn(async () => null),
    chooseExcludedLabels: vi.fn(async () => []),
    chooseIndividualLabel: vi.fn(async () => "C:\\KindMeat\\Labels\\돼지고기\\항정살500g.lafx"),
    chooseInventoryWorkbook: vi.fn(async () => null),
    chooseLabelFolder: vi.fn(async () => null),
    chooseOutputDirectory: vi.fn(async () => null),
    getConnection: vi.fn(async () => snapshot.connection),
    getSnapshot: vi.fn(async () => snapshot),
    listLabelFiles: vi.fn(async () => ({
      kind: "loaded" as const,
      labelFolder: snapshot.settings.labelFolder,
      relativePaths: ["돼지고기/항정살500g.lafx", "돼지고기/목살500g.lafx"],
    })),
    openSplitLabelFolders: vi.fn(async () => ({ kind: "opened" as const })),
    runValidation,
    saveSettings: vi.fn(async (settings) => ({ ...snapshot, settings })),
  }
}

afterEach(() => {
  Reflect.deleteProperty(window, "kindMeatDesktop")
})

describe("G004 correction and review workflow", () => {
  test("submits_a_scanned_individual_correction_without_a_confirmation_step", async () => {
    // Given
    const user = userEvent.setup()
    const runValidation = vi.fn(async () => completedResult)
    const api = createApi(runValidation)
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "개별 라벨 수정" }))
    await user.click(screen.getByRole("button", { name: "개별 라벨 선택" }))

    // When
    const trigger = screen.getByRole("button", { name: "현장 이력번호 정정" })
    await user.click(trigger)
    const dialog = screen.getByRole("dialog", { name: "현장 이력번호 정정" })
    const labelSelect = within(dialog).getByLabelText("정정할 라벨")
    const historyInput = within(dialog).getByLabelText("새 이력번호")

    // Then
    expect(labelSelect).toHaveValue("돼지고기/항정살500g.lafx")
    expect(historyInput).toHaveFocus()
    expect(historyInput).toHaveAttribute("inputmode", "numeric")
    expect(historyInput).toHaveAttribute("type", "text")
    expect(historyInput).toHaveAttribute("autocomplete", "off")
    expect(historyInput).toHaveAttribute("autocapitalize", "none")
    expect(historyInput).toHaveAttribute("spellcheck", "false")
    expect(historyInput).toHaveAttribute("enterkeyhint", "done")
    expect(historyInput).not.toHaveAttribute("maxlength")
    expect(historyInput).toHaveAttribute("placeholder", "바코드를 스캔하거나 번호를 입력하세요")

    await user.type(historyInput, "915047900063{Enter}")
    await waitFor(() =>
      expect(runValidation).toHaveBeenCalledWith({
        historyCorrection: {
          historyNumber: "915047900063",
          relativePath: "돼지고기/항정살500g.lafx",
        },
        labelPath: "C:\\KindMeat\\Labels\\돼지고기\\항정살500g.lafx",
        mode: "individual",
      }),
    )
    expect(runValidation).toHaveBeenCalledOnce()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByText(/확인할까요/u)).toBeNull()
  })

  test("focuses_each_missing_correction_field_and_restores_the_trigger_on_escape", async () => {
    // Given
    const user = userEvent.setup()
    const api = createApi(vi.fn(async () => completedResult))
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    const trigger = screen.getByRole("button", { name: "현장 이력번호 정정" })
    await user.click(trigger)
    const dialog = screen.getByRole("dialog", { name: "현장 이력번호 정정" })
    expect(within(dialog).getByLabelText("정정할 라벨")).toHaveFocus()

    // When / Then: missing label
    await user.click(within(dialog).getByRole("button", { name: "정정하고 검증 시작" }))
    expect(within(dialog).getByRole("alert")).toHaveTextContent("정정할 라벨을 선택하세요")
    expect(within(dialog).getByLabelText("정정할 라벨")).toHaveFocus()

    // When / Then: missing history
    await user.selectOptions(within(dialog).getByLabelText("정정할 라벨"), "돼지고기/목살500g.lafx")
    await user.click(within(dialog).getByRole("button", { name: "정정하고 검증 시작" }))
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "새 이력번호를 입력하거나 스캔하세요.",
    )
    const historyInput = within(dialog).getByLabelText("새 이력번호")
    expect(historyInput).toHaveFocus()

    await user.type(historyInput, "   {Enter}")
    expect(api.runValidation).not.toHaveBeenCalled()
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "새 이력번호를 입력하거나 스캔하세요.",
    )

    // When / Then: Escape
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("dialog", { name: "현장 이력번호 정정" })).toBeNull()
    expect(trigger).toHaveFocus()
  })

  test("keeps_a_blocked_correction_open_with_the_privileged_error", async () => {
    // Given
    const user = userEvent.setup()
    const blocked: DesktopValidationResult = {
      kind: "blocked",
      message: "등록되지 않은 이력번호입니다. 번호를 다시 확인하세요.",
      reason: "history_number_not_registered",
    }
    const validation = Promise.withResolvers<DesktopValidationResult>()
    const api = createApi(vi.fn(async () => await validation.promise))
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "현장 이력번호 정정" }))
    const dialog = screen.getByRole("dialog", { name: "현장 이력번호 정정" })
    await user.selectOptions(within(dialog).getByLabelText("정정할 라벨"), "돼지고기/목살500g.lafx")

    // When
    const historyInput = within(dialog).getByLabelText("새 이력번호")
    await user.type(historyInput, "123{Enter}")
    expect(within(dialog).getByRole("button", { name: "정정 검증 중입니다" })).toBeDisabled()
    validation.resolve(blocked)

    // Then
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(blocked.message)
    expect(historyInput).toHaveValue("123")
    expect(screen.getByRole("dialog", { name: "현장 이력번호 정정" })).toBeVisible()
  })

  test("submits_all_review_choices_once_then_reruns_validation_once", async () => {
    // Given
    const user = userEvent.setup()
    const runValidation = vi
      .fn<KindMeatDesktopApi["runValidation"]>()
      .mockResolvedValueOnce(reviewRequired)
      .mockResolvedValueOnce(completedResult)
    const api = createApi(runValidation)
    const acceptance = Promise.withResolvers<{
      readonly acceptedRelativePaths: string[]
      readonly kind: "accepted"
    }>()
    api.acceptHistoryReviews.mockImplementation(async () => await acceptance.promise)
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    // When
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    const dialog = await screen.findByRole("dialog", { name: "이력번호 선택 필요 · 2개" })

    // Then
    expect(within(dialog).getByRole("heading", { name: firstToken.relativePath })).toBeVisible()
    expect(within(dialog).getByRole("heading", { name: secondToken.relativePath })).toBeVisible()
    expect(within(dialog).getByRole("heading", { name: "이력번호 선택 필요 · 2개" })).toHaveFocus()
    expect(within(dialog).getByRole("radio", { name: /XLSX 기준.*추천/u })).toBeChecked()
    expect(within(dialog).getAllByText("추천")).toHaveLength(1)
    expect(within(dialog).getByRole("radio", { name: "번호 없음 · 선택할 수 없음" })).toBeDisabled()
    expect(within(dialog).getByRole("radio", { name: /현재 라벨.*917090000815/u })).toBeChecked()

    await user.click(within(dialog).getByRole("button", { name: "선택한 번호로 계속" }))
    expect(within(dialog).getByRole("button", { name: "선택 저장 중입니다" })).toBeDisabled()
    await waitFor(() => expect(api.acceptHistoryReviews).toHaveBeenCalledOnce())
    expect(api.acceptHistoryReviews).toHaveBeenCalledWith([
      { choice: "xlsx", token: firstToken },
      { choice: "current", token: secondToken },
    ])
    acceptance.resolve({
      acceptedRelativePaths: [firstToken.relativePath, secondToken.relativePath],
      kind: "accepted",
    })
    await waitFor(() => expect(runValidation).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole("status", { name: "라벨 수정 완료" })).toBeVisible()
  })

  test("refreshes_the_review_dialog_with_an_alert_when_a_source_changed", async () => {
    // Given
    const user = userEvent.setup()
    const refreshedItem = reviewRequired.items.find(
      (item) => item.relativePath === secondToken.relativePath,
    )
    if (refreshedItem === undefined) throw new Error("Expected second review item")
    const refreshedReview: DesktopValidationResult = {
      ...reviewRequired,
      items: [refreshedItem],
    }
    const runValidation = vi
      .fn<KindMeatDesktopApi["runValidation"]>()
      .mockResolvedValueOnce(reviewRequired)
      .mockResolvedValueOnce(refreshedReview)
    const api = createApi(runValidation)
    api.acceptHistoryReviews.mockResolvedValue({
      acceptedRelativePaths: [firstToken.relativePath],
      failedRelativePath: secondToken.relativePath,
      kind: "rejected",
      reason: "source_changed",
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    // When
    const firstDialog = await screen.findByRole("dialog", { name: "이력번호 선택 필요 · 2개" })
    await user.click(within(firstDialog).getByRole("button", { name: "선택한 번호로 계속" }))

    // Then
    const refreshedDialog = await screen.findByRole("dialog", { name: "이력번호 선택 필요 · 1개" })
    expect(within(refreshedDialog).getByRole("alert")).toHaveTextContent(
      "원본이 변경되어 선택 항목을 다시 불러왔습니다",
    )
    expect(
      within(refreshedDialog).getByRole("heading", { name: secondToken.relativePath }),
    ).toBeVisible()
    expect(runValidation).toHaveBeenCalledTimes(2)
  })

  test("disables_review_submission_when_the_plural_api_is_unavailable", async () => {
    // Given
    const user = userEvent.setup()
    const runValidation = vi.fn(async () => reviewRequired)
    const { acceptHistoryReviews: unavailable, ...api } = createApi(runValidation)
    expect(unavailable).toBeTypeOf("function")
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    // When
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    // Then
    const dialog = await screen.findByRole("dialog", { name: "이력번호 선택 필요 · 2개" })
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "이력번호 선택 기능을 사용할 수 없습니다",
    )
    expect(within(dialog).getByRole("button", { name: "선택한 번호로 계속" })).toBeDisabled()
  })

  test("cancels_review_with_escape_and_restores_the_idle_validation_action", async () => {
    // Given
    const user = userEvent.setup()
    const runValidation = vi.fn(async () => reviewRequired)
    const api = createApi(runValidation)
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    const runButton = screen.getByRole("button", { name: "라벨 검증 및 수정" })
    await user.click(runButton)
    const dialog = await screen.findByRole("dialog", { name: "이력번호 선택 필요 · 2개" })
    expect(within(dialog).getByRole("heading", { name: "이력번호 선택 필요 · 2개" })).toHaveFocus()
    expect(within(dialog).getByRole("button", { name: "검증 취소" })).toBeVisible()

    // When
    await user.keyboard("{Escape}")

    // Then
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(runButton).toHaveFocus()
    expect(runButton).toBeEnabled()
    expect(api.acceptHistoryReviews).not.toHaveBeenCalled()
  })

  test("keeps_an_ordinary_run_to_one_invocation_and_zero_dialogs", async () => {
    // Given
    const user = userEvent.setup()
    const runValidation = vi.fn(async () => completedResult)
    const api = createApi(runValidation)
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    // When
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    // Then
    expect(await screen.findByRole("status", { name: "라벨 수정 완료" })).toBeVisible()
    expect(runValidation).toHaveBeenCalledOnce()
    expect(api.acceptHistoryReviews).not.toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  test("groups_every_verified_file_under_success_with_visible_provenance", async () => {
    // Given
    const user = userEvent.setup()
    const api = createApi(vi.fn(async () => completedResult))
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    // When
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    // Then
    const verifiedTerm = screen.getByText("검증 완료", { selector: "dt" })
    const counts = verifiedTerm.closest("dl")
    if (counts === null) throw new Error("Expected verification count list")
    expect(counts).toHaveAttribute("aria-label", "검증 처리 수")
    const expectedCounts: Readonly<Record<string, string>> = {
      "검증 완료": "4",
      "앱 정정·직원 확인 반영": "1",
      "외부 수정 자동 반영": "1",
      "라벨 번호 검증 사용": "1",
      "수정 제외": "1",
    }
    for (const [label, count] of Object.entries(expectedCounts)) {
      expect(
        within(counts).getByText(label, { selector: "dt" }).nextElementSibling,
      ).toHaveTextContent(count)
    }

    await user.click(screen.getByRole("button", { name: "상세 보기" }))
    const ledger = screen.getByRole("heading", { name: "이번 작업 파일 내역" }).closest("section")
    if (ledger === null) throw new Error("Expected file ledger")
    expect(within(ledger).getAllByRole("heading", { level: 3 })).toHaveLength(2)
    expect(within(ledger).getByRole("heading", { name: /검증 완료 4/u })).toBeVisible()
    expect(within(ledger).getByRole("heading", { name: /수정 제외 1/u })).toBeVisible()
    expect(within(ledger).getByText("XLSX 확인")).toBeVisible()
    expect(within(ledger).getByText("앱 정정·직원 확인")).toBeVisible()
    expect(within(ledger).getByText("외부 수정 자동 반영")).toBeVisible()
    expect(within(ledger).getByText("라벨 번호 검증")).toBeVisible()
  })

  test("keeps_the_review_body_scrollable_and_controls_touch_sized", async () => {
    // Given
    const user = userEvent.setup()
    const style = document.createElement("style")
    style.textContent = `${await readFile("apps/desktop/src/styles/tokens.css", "utf8")}\n${await readFile(
      "apps/desktop/src/styles/product.css",
      "utf8",
    )}`
    document.head.append(style)
    const api = createApi(vi.fn(async () => reviewRequired))
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })

    try {
      render(<ProductApp />)
      await screen.findByRole("heading", { name: "전체 라벨 수정" })
      await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
      const dialog = await screen.findByRole("dialog", { name: "이력번호 선택 필요 · 2개" })
      const body = dialog.querySelector<HTMLElement>(".history-review-body")
      const form = dialog.querySelector<HTMLFormElement>(".history-review-form")
      const header = dialog.querySelector<HTMLElement>(".result-details-header")
      if (body === null) throw new Error("Expected history review body")
      if (form === null) throw new Error("Expected history review form")
      if (header === null) throw new Error("Expected history review header")

      // When / Then
      expect(getComputedStyle(dialog).overflow).toBe("hidden")
      expect(header.parentElement).toBe(form)
      expect(getComputedStyle(form).gridTemplateRows).toBe("auto minmax(0, 1fr) auto")
      expect(getComputedStyle(header).position).toBe("relative")
      expect(getComputedStyle(header).zIndex).toBe("2")
      expect(getComputedStyle(body).overflowY).toBe("auto")
      expect(
        getComputedStyle(within(dialog).getByRole("button", { name: "선택한 번호로 계속" }))
          .minHeight,
      ).toBe("var(--control-min)")
    } finally {
      style.remove()
    }
  })
})
