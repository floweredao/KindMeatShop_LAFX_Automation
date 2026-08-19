import { render, screen, waitFor, within } from "@testing-library/react"
import "@testing-library/jest-dom/vitest"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, test, vi } from "vitest"
import type {
  DesktopSettings,
  DesktopSnapshot,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { ProductApp } from "../src/ProductApp.tsx"

const emptySettings: DesktopSettings = {
  archiveDirectory: "",
  inventoryWorkbook: "",
  labelFolder: "",
  meatWatchSystemId: "",
  openAtLogin: false,
  outputDirectory: "",
}

const completedResult: DesktopValidationResult = {
  dateOnlyLabels: [],
  editedCount: 3,
  failedFiles: [],
  archivedCount: 1,
  kind: "completed",
  modifiedFiles: ["돼지고기/항정살500g.lafx", "돼지고기/갈비살500g.lafx", "냉장/등심500g.lafx"],
  outputPath: "C:\\KindMeat\\Output\\KindMeat_Patched_Labels",
  replacementList: [],
}

function createDesktopApi(snapshot: DesktopSnapshot): KindMeatDesktopApi {
  return {
    chooseIndividualLabel: vi.fn(async () => "C:\\KindMeat\\Labels\\냉장\\등심500g.lafx"),
    chooseArchiveDirectory: vi.fn(async () => "C:\\KindMeat\\Archive"),
    chooseInventoryWorkbook: vi.fn(async () => "C:\\KindMeat\\inventory.xlsx"),
    chooseLabelFolder: vi.fn(async () => "C:\\KindMeat\\Labels"),
    chooseOutputDirectory: vi.fn(async () => "C:\\KindMeat\\Output"),
    getSnapshot: vi.fn(async () => snapshot),
    listLabelFiles: vi.fn(async () => ({
      kind: "loaded" as const,
      labelFolder: snapshot.settings.labelFolder,
      relativePaths: ["냉장/등심500g.lafx", "돼지고기/갈비살500g.lafx", "돼지고기/항정살500g.lafx"],
    })),
    runValidation: vi.fn(async () => completedResult),
    saveSettings: vi.fn(async (settings) => ({ ...snapshot, settings })),
  }
}

afterEach(() => {
  Reflect.deleteProperty(window, "kindMeatDesktop")
})

describe("ProductApp", () => {
  test("loads fail-closed settings and explains the minimum required paths", async () => {
    const api = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: emptySettings,
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    expect(await screen.findByRole("heading", { level: 1, name: "라벨 검증" })).toBeVisible()
    expect(screen.getByRole("button", { name: "라벨 검증 및 수정" })).toBeDisabled()
    expect(
      screen.getByText(
        "라벨 폴더, 출력 폴더, 아카이브 폴더와 수정 범위에 필요한 항목을 준비하세요.",
      ),
    ).toBeVisible()
  })

  test("navigates to settings, chooses all paths, and persists them", async () => {
    const user = userEvent.setup()
    const snapshot: DesktopSnapshot = {
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: emptySettings,
    }
    const api = createDesktopApi(snapshot)
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { level: 1, name: "라벨 검증" })
    await user.click(screen.getByRole("button", { name: "설정" }))
    const chooseButtons = screen.getAllByRole("button", { name: "선택" })
    expect(chooseButtons).toHaveLength(4)
    for (const button of chooseButtons) await user.click(button)
    await user.type(screen.getByLabelText("MeatWatch 시스템 ID"), "shop2000")
    await user.click(screen.getByRole("checkbox", { name: "Windows 시작 시 자동 실행" }))
    await user.click(screen.getByRole("button", { name: "설정 저장" }))

    await waitFor(() =>
      expect(api.saveSettings).toHaveBeenCalledWith({
        archiveDirectory: "C:\\KindMeat\\Archive",
        inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "shop2000",
        openAtLogin: true,
        outputDirectory: "C:\\KindMeat\\Output",
      }),
    )
    expect(screen.getAllByText("필수")).toHaveLength(3)
  })

  test("resets_the_mobile_page_position_when_navigating", async () => {
    const api = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: emptySettings,
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "라벨 검증" })
    document.documentElement.scrollTop = 65
    document.body.scrollTop = 65
    await userEvent.setup().click(screen.getByRole("button", { name: "설정" }))

    expect(document.documentElement.scrollTop).toBe(0)
    expect(document.body.scrollTop).toBe(0)
  })

  test("persists_a_cold_only_setup_without_xlsx_or_meatwatch", async () => {
    const user = userEvent.setup()
    const snapshot: DesktopSnapshot = {
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: emptySettings,
    }
    const api = createDesktopApi(snapshot)
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { level: 1, name: "라벨 검증" })
    await user.click(screen.getByRole("button", { name: "설정" }))
    const labelField = screen.getByText("라벨 폴더").closest(".file-setting-field")
    const outputField = screen.getByText("출력 폴더").closest(".file-setting-field")
    const archiveField = screen.getByText("아카이브 폴더").closest(".file-setting-field")
    if (labelField === null || outputField === null || archiveField === null) {
      throw new Error("Expected required folder fields")
    }
    await user.click(within(labelField as HTMLElement).getByRole("button", { name: "선택" }))
    await user.click(within(outputField as HTMLElement).getByRole("button", { name: "선택" }))
    await user.click(within(archiveField as HTMLElement).getByRole("button", { name: "선택" }))
    await user.click(screen.getByRole("button", { name: "설정 저장" }))

    await waitFor(() =>
      expect(api.saveSettings).toHaveBeenCalledWith({
        archiveDirectory: "C:\\KindMeat\\Archive",
        inventoryWorkbook: "",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output",
      }),
    )
  })

  test("shows the combined replacement list and the final file ledger", async () => {
    const api = createDesktopApi({ connection: { kind: "connected" }, settings: emptySettings })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp scenario="notices" />)

    expect(
      await screen.findByText(
        (_, element) =>
          element?.tagName === "STRONG" &&
          element.textContent === "한우 등심(803003009023), 최대 소비기한 2일 지남",
      ),
    ).toBeVisible()
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === "STRONG" &&
          element.textContent === "수입 삼겹살(803009603682), 최대 소비기한 61일 남음",
      ),
    ).toBeVisible()
    expect(screen.getByText("기한 지남")).toBeVisible()
    expect(screen.getByText("교체 예정")).toBeVisible()
    const summary = screen.getByRole("heading", { name: "이번 파일 작업 내역" }).closest("section")
    if (summary === null) {
      throw new Error("Expected the work summary")
    }
    expect(within(summary).getByText("수정 완료 3")).toBeVisible()
    expect(within(summary).getByText("수정 제외 1")).toBeVisible()
    expect(within(summary).getByText("아카이브 1")).toBeVisible()
    const ledger = screen.getByRole("heading", { name: "이번 작업 파일 내역" }).closest("section")
    if (ledger === null) {
      throw new Error("Expected the detailed file ledger")
    }
    expect(within(ledger).getByText("돼지고기/항정살500g.lafx")).toBeVisible()
    expect(within(ledger).getByText("냉장/한우등심500g.lafx")).toBeVisible()
    expect(summary.compareDocumentPosition(ledger) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test("separates fully updated and date-only labels in the detailed ledger", async () => {
    const api = createDesktopApi({ connection: { kind: "connected" }, settings: emptySettings })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp scenario="notices" />)

    const summaryHeading = await screen.findByRole("heading", { name: "이번 파일 작업 내역" })
    const summary = summaryHeading.closest("section")
    const ledgerHeading = screen.getByRole("heading", { name: "이번 작업 파일 내역" })
    const ledger = ledgerHeading.closest("section")
    if (summary === null || ledger === null) {
      throw new Error("Expected both summary and detailed ledger")
    }

    expect(within(summary).getByText("수정 완료 3")).toBeVisible()
    expect(within(summary).getByText("날짜만 수정 1")).toBeVisible()
    expect(within(summary).queryByText("이력번호·날짜 수정 완료")).toBeNull()

    const fullyUpdatedHeading = within(ledger).getByRole("heading", {
      name: /이력번호·날짜 수정 완료/,
    })
    const fullyUpdated = fullyUpdatedHeading.closest("section")
    const dateOnlyHeading = within(ledger).getByRole("heading", { name: /날짜만 수정/ })
    const dateOnly = dateOnlyHeading.closest("section")
    if (fullyUpdated === null || dateOnly === null) {
      throw new Error("Expected full-update and date-only result groups")
    }

    expect(within(fullyUpdated).getByText("돼지고기/수입삼겹살500g(구이용).lafx")).toBeVisible()
    expect(within(fullyUpdated).queryByText("돼지고기/가브리살500g(구이용).lafx")).toBeNull()
    expect(within(dateOnly).getByText("돼지고기/가브리살500g(구이용).lafx")).toBeVisible()
    expect(within(dateOnly).getByText("이력번호 없음 · 날짜만 수정")).toBeVisible()
  })

  test("shows_an_empty_work_summary_before_the_first_run", async () => {
    const api = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: emptySettings,
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    const summary = await screen.findByRole("heading", { name: "이번 파일 작업 내역" })
    expect(summary).toBeVisible()
    expect(screen.getByText("아직 실행한 작업이 없습니다.")).toBeVisible()
  })

  test("runs bulk mode with an explicit bulk request", async () => {
    const user = userEvent.setup()
    const api = createDesktopApi({
      connection: { kind: "connected" },
      settings: {
        archiveDirectory: "C:\\KindMeat\\Archive",
        inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "shop2000",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { level: 1, name: "라벨 검증" })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    await waitFor(() =>
      expect(api.runValidation).toHaveBeenCalledWith({
        excludedLabelPaths: [],
        listedLabelFolder: "C:\\KindMeat\\Labels",
        listedLabelPaths: [
          "냉장/등심500g.lafx",
          "돼지고기/갈비살500g.lafx",
          "돼지고기/항정살500g.lafx",
        ],
        mode: "bulk",
      }),
    )
    expect(screen.getByText("수정 완료 3")).toBeVisible()
  })

  test("requires XLSX when bulk targets include non-cold labels", async () => {
    const api = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: {
        archiveDirectory: "C:\\KindMeat\\Archive",
        inventoryWorkbook: "",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByText("돼지고기/갈비살500g.lafx")
    expect(screen.getByText("냉장 외 라벨은 XLSX가 필요합니다")).toBeVisible()
    expect(screen.getByRole("button", { name: "라벨 검증 및 수정" })).toBeDisabled()
    expect(api.runValidation).not.toHaveBeenCalled()
  })

  test("selects one cold label and requires MeatWatch without XLSX", async () => {
    const user = userEvent.setup()
    const api = createDesktopApi({
      connection: { kind: "connected" },
      settings: {
        archiveDirectory: "C:\\KindMeat\\Archive",
        inventoryWorkbook: "",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "shop2000",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { level: 1, name: "라벨 검증" })
    await user.click(screen.getByRole("tab", { name: /개별 라벨 수정/ }))
    await user.click(screen.getByRole("button", { name: "개별 라벨 선택" }))
    expect(screen.getByText("냉장 라벨은 XLSX를 사용하지 않습니다")).toBeVisible()
    expect(screen.getByText("라벨에 적힌 이력번호를 승인된 API로 확인합니다")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    await waitFor(() =>
      expect(api.runValidation).toHaveBeenCalledWith({
        labelPath: "C:\\KindMeat\\Labels\\냉장\\등심500g.lafx",
        mode: "individual",
      }),
    )
  })

  test("registers_bulk_exceptions_from_the_source_folder_list", async () => {
    const user = userEvent.setup()
    const api = createDesktopApi({
      connection: { kind: "connected" },
      settings: {
        archiveDirectory: "C:\\KindMeat\\Archive",
        inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "shop2000",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    expect(await screen.findByRole("heading", { name: "예외 파일 등록" })).toBeVisible()
    await user.click(await screen.findByRole("checkbox", { name: "냉장/등심500g.lafx 제외" }))
    expect(screen.getByText("수정에서 제외할 파일 1개")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    await waitFor(() =>
      expect(api.runValidation).toHaveBeenCalledWith({
        excludedLabelPaths: ["냉장/등심500g.lafx"],
        listedLabelFolder: "C:\\KindMeat\\Labels",
        listedLabelPaths: [
          "냉장/등심500g.lafx",
          "돼지고기/갈비살500g.lafx",
          "돼지고기/항정살500g.lafx",
        ],
        mode: "bulk",
      }),
    )
  })

  test("locks_scope_controls_while_validation_is_running", async () => {
    const user = userEvent.setup()
    const baseApi = createDesktopApi({
      connection: { kind: "connected" },
      settings: {
        archiveDirectory: "C:\\KindMeat\\Archive",
        inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "shop2000",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    let finishValidation: ((result: DesktopValidationResult) => void) | undefined
    const api: KindMeatDesktopApi = {
      ...baseApi,
      runValidation: vi.fn(
        async () =>
          new Promise<DesktopValidationResult>((resolve) => {
            finishValidation = resolve
          }),
      ),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    const excludedCheckbox = await screen.findByRole("checkbox", {
      name: "냉장/등심500g.lafx 제외",
    })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    expect(excludedCheckbox).toBeDisabled()
    expect(screen.getByRole("tab", { name: /개별 라벨 수정/ })).toBeDisabled()
    expect(screen.getByRole("button", { name: "목록 새로고침" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "설정" })).toBeDisabled()
    expect(api.runValidation).toHaveBeenCalledTimes(1)

    finishValidation?.(completedResult)
    await waitFor(() => expect(screen.getByText("수정 완료 3")).toBeVisible())
    expect(excludedCheckbox).toBeEnabled()
  })

  test("locks_validation_navigation_while_settings_are_saving", async () => {
    const user = userEvent.setup()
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
    const baseApi = createDesktopApi(configuredSnapshot)
    let finishSave: ((snapshot: DesktopSnapshot) => void) | undefined
    const api: KindMeatDesktopApi = {
      ...baseApi,
      saveSettings: vi.fn(
        async () =>
          new Promise<DesktopSnapshot>((resolve) => {
            finishSave = resolve
          }),
      ),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "라벨 검증" })
    await user.click(screen.getByRole("button", { name: "설정" }))
    await user.click(screen.getByRole("checkbox", { name: "Windows 시작 시 자동 실행" }))
    await user.click(screen.getByRole("button", { name: "설정 저장" }))

    expect(screen.getByRole("button", { name: "검증" })).toBeDisabled()
    expect(api.runValidation).not.toHaveBeenCalled()

    finishSave?.(configuredSnapshot)
    await waitFor(() => expect(screen.getByRole("button", { name: "검증" })).toBeEnabled())
  })

  test("reloads_the_source_list_after_inventory_drift_is_reported", async () => {
    const user = userEvent.setup()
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
    const baseApi = createDesktopApi(configuredSnapshot)
    const listLabelFiles = vi
      .fn<KindMeatDesktopApi["listLabelFiles"]>()
      .mockResolvedValueOnce({
        kind: "loaded",
        labelFolder: configuredSnapshot.settings.labelFolder,
        relativePaths: ["냉장/등심500g.lafx"],
      })
      .mockResolvedValueOnce({
        kind: "loaded",
        labelFolder: configuredSnapshot.settings.labelFolder,
        relativePaths: ["냉장/등심500g.lafx", "냉장/새라벨500g.lafx"],
      })
    const api: KindMeatDesktopApi = {
      ...baseApi,
      listLabelFiles,
      runValidation: vi.fn(async () => ({
        kind: "blocked" as const,
        message: "원본 라벨 폴더의 파일 목록이 바뀌었습니다.",
        reason: "label_inventory_changed",
      })),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("checkbox", { name: "냉장/등심500g.lafx 제외" })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    expect(await screen.findByRole("checkbox", { name: "냉장/새라벨500g.lafx 제외" })).toBeVisible()
    expect(listLabelFiles).toHaveBeenCalledTimes(2)
  })

  test("starts_a_new_app_session_without_the_previous_individual_label", async () => {
    const user = userEvent.setup()
    const api = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: {
        archiveDirectory: "C:\\KindMeat\\Archive",
        inventoryWorkbook: "",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    const firstSession = render(<ProductApp />)

    await screen.findByRole("heading", { level: 1, name: "라벨 검증" })
    await user.click(screen.getByRole("tab", { name: /개별 라벨 수정/ }))
    await user.click(screen.getByRole("button", { name: "개별 라벨 선택" }))
    expect(screen.getByText("C:\\KindMeat\\Labels\\냉장\\등심500g.lafx")).toBeVisible()
    firstSession.unmount()

    render(<ProductApp />)
    await screen.findByRole("heading", { level: 1, name: "라벨 검증" })
    await user.click(screen.getByRole("tab", { name: /개별 라벨 수정/ }))
    expect(screen.getByRole("button", { name: "개별 라벨 선택" })).toBeVisible()
    expect(screen.queryByText("C:\\KindMeat\\Labels\\냉장\\등심500g.lafx")).toBeNull()
  })

  test("allows_validation_attempt_when_connection_preflight_is_blocked", async () => {
    const user = userEvent.setup()
    const baseApi = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: {
        archiveDirectory: "C:\\KindMeat\\Archive",
        inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    const api: KindMeatDesktopApi = {
      ...baseApi,
      chooseIndividualLabel: vi.fn(async () => "C:\\KindMeat\\Labels\\국내산\\등심500g.lafx"),
      runValidation: vi.fn(async () => ({
        kind: "blocked" as const,
        message: "모든 수정 대상 라벨의 이력번호 확인에 승인된 API 설정이 필요합니다.",
        reason: "meatwatch_blocked",
      })),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { level: 1, name: "라벨 검증" })
    await user.click(screen.getByRole("tab", { name: /개별 라벨 수정/ }))
    await user.click(screen.getByRole("button", { name: "개별 라벨 선택" }))
    expect(screen.getByText("실행할 때 API 연결과 이력번호를 다시 확인합니다")).toBeVisible()
    const runButton = screen.getByRole("button", { name: "라벨 검증 및 수정" })
    expect(runButton).toBeEnabled()
    await user.click(runButton)

    await waitFor(() => {
      expect(api.runValidation).toHaveBeenCalledWith({
        labelPath: "C:\\KindMeat\\Labels\\국내산\\등심500g.lafx",
        mode: "individual",
      })
    })
    expect(
      screen.getByText("모든 수정 대상 라벨의 이력번호 확인에 승인된 API 설정이 필요합니다."),
    ).toBeVisible()
  })
})
