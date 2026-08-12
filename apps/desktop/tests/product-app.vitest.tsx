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
  inventoryWorkbook: "",
  labelFolder: "",
  meatWatchSystemId: "",
  outputDirectory: "",
}

const completedResult: DesktopValidationResult = {
  dateOnlyLabels: [],
  editedCount: 3,
  failedFiles: [],
  kind: "completed",
  modifiedFiles: ["돼지고기/항정살500g.lafx", "돼지고기/갈비살500g.lafx", "냉장/등심500g.lafx"],
  outputPath: "C:\\KindMeat\\Output\\KindMeat_Patched_Labels",
  replacementList: [],
}

function createDesktopApi(snapshot: DesktopSnapshot): KindMeatDesktopApi {
  return {
    chooseIndividualLabel: vi.fn(async () => "C:\\KindMeat\\Labels\\냉장\\등심500g.lafx"),
    chooseInventoryWorkbook: vi.fn(async () => "C:\\KindMeat\\inventory.xlsx"),
    chooseLabelFolder: vi.fn(async () => "C:\\KindMeat\\Labels"),
    chooseOutputDirectory: vi.fn(async () => "C:\\KindMeat\\Output"),
    getSnapshot: vi.fn(async () => snapshot),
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
      screen.getByText("라벨 폴더, 출력 폴더와 수정 범위에 필요한 항목을 준비하세요."),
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
    expect(chooseButtons).toHaveLength(3)
    for (const button of chooseButtons) await user.click(button)
    await user.type(screen.getByLabelText("MeatWatch 시스템 ID"), "shop2000")
    await user.click(screen.getByRole("button", { name: "설정 저장" }))

    await waitFor(() =>
      expect(api.saveSettings).toHaveBeenCalledWith({
        inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "shop2000",
        outputDirectory: "C:\\KindMeat\\Output",
      }),
    )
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
    if (labelField === null || outputField === null) {
      throw new Error("Expected required folder fields")
    }
    await user.click(within(labelField as HTMLElement).getByRole("button", { name: "선택" }))
    await user.click(within(outputField as HTMLElement).getByRole("button", { name: "선택" }))
    await user.click(screen.getByRole("button", { name: "설정 저장" }))

    await waitFor(() =>
      expect(api.saveSettings).toHaveBeenCalledWith({
        inventoryWorkbook: "",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "",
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
    const ledger = screen.getByRole("heading", { name: "이번 작업 파일 내역" }).closest("section")
    expect(ledger).not.toBeNull()
    expect(within(ledger as HTMLElement).getByText("돼지고기/항정살500g.lafx")).toBeVisible()
    expect(within(ledger as HTMLElement).getByText("냉장/한우등심500g.lafx")).toBeVisible()
  })

  test("runs bulk mode with an explicit bulk request", async () => {
    const user = userEvent.setup()
    const api = createDesktopApi({
      connection: { kind: "connected" },
      settings: {
        inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "shop2000",
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { level: 1, name: "라벨 검증" })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    await waitFor(() => expect(api.runValidation).toHaveBeenCalledWith({ mode: "bulk" }))
    expect(screen.getByText("라벨 3개를 수정했습니다.")).toBeVisible()
  })

  test("selects one cold label and runs it without XLSX or MeatWatch", async () => {
    const user = userEvent.setup()
    const api = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: {
        inventoryWorkbook: "",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "",
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { level: 1, name: "라벨 검증" })
    await user.click(screen.getByRole("tab", { name: /개별 라벨 수정/ }))
    await user.click(screen.getByRole("button", { name: "개별 라벨 선택" }))
    expect(screen.getByText("냉장 라벨은 XLSX를 사용하지 않습니다")).toBeVisible()
    expect(screen.getByText("냉장 라벨은 이력번호를 조회하지 않습니다")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    await waitFor(() =>
      expect(api.runValidation).toHaveBeenCalledWith({
        labelPath: "C:\\KindMeat\\Labels\\냉장\\등심500g.lafx",
        mode: "individual",
      }),
    )
  })

  test("starts_a_new_app_session_without_the_previous_individual_label", async () => {
    const user = userEvent.setup()
    const api = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: {
        inventoryWorkbook: "",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "",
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

  test("allows_a_non_cold_individual_label_to_check_xlsx_without_preconnecting_meatwatch", async () => {
    const user = userEvent.setup()
    const baseApi = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: {
        inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "",
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    const api: KindMeatDesktopApi = {
      ...baseApi,
      chooseIndividualLabel: vi.fn(async () => "C:\\KindMeat\\Labels\\국내산\\등심500g.lafx"),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { level: 1, name: "라벨 검증" })
    await user.click(screen.getByRole("tab", { name: /개별 라벨 수정/ }))
    await user.click(screen.getByRole("button", { name: "개별 라벨 선택" }))
    expect(screen.getByText("필요 시 조회")).toBeVisible()
    expect(screen.getByRole("button", { name: "라벨 검증 및 수정" })).toBeEnabled()
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    await waitFor(() =>
      expect(api.runValidation).toHaveBeenCalledWith({
        labelPath: "C:\\KindMeat\\Labels\\국내산\\등심500g.lafx",
        mode: "individual",
      }),
    )
  })
})
