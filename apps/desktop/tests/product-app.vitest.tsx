import { render, screen, waitFor, within } from "@testing-library/react"
import "@testing-library/jest-dom/vitest"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, test, vi } from "vitest"
import type {
  DesktopConnection,
  DesktopSettings,
  DesktopSnapshot,
  DesktopSplitLabelFolderResult,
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
  completionEntryId: "11111111-1111-4111-8111-111111111111",
  splitFoldersAvailable: true,
  editedCount: 3,
  failedFiles: [],
  historySources: [
    { relativePath: "돼지고기/항정살500g.lafx", source: "xlsx" },
    { relativePath: "돼지고기/갈비살500g.lafx", source: "xlsx" },
    { relativePath: "냉장/등심500g.lafx", source: "embedded" },
  ],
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
    chooseExcludedLabels: vi.fn(async () => []),
    chooseInventoryWorkbook: vi.fn(async () => "C:\\KindMeat\\inventory.xlsx"),
    chooseLabelFolder: vi.fn(async () => "C:\\KindMeat\\Labels"),
    chooseOutputDirectory: vi.fn(async () => "C:\\KindMeat\\Output"),
    getConnection: vi.fn(async () => snapshot.connection),
    getSnapshot: vi.fn(async () => snapshot),
    openSplitLabelFolders: vi.fn(async () => ({ kind: "opened" as const })),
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
  test("shows_the_affected_file_and_recovery_steps_for_an_unsafe_label_change", async () => {
    // Given
    const user = userEvent.setup()
    const affectedPath = "돼지고기/수입삼겹살(구이용)500g.lafx"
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
    const api: KindMeatDesktopApi = {
      ...createDesktopApi(snapshot),
      runValidation: vi.fn(async () => ({
        issue: {
          changeKind: "content_outside_editable_fields" as const,
          relativePath: affectedPath,
        },
        kind: "blocked" as const,
        message: "허용된 날짜·이력번호 필드 밖의 라벨 내용이 변경되었습니다.",
        reason: "unsafe_byte_scope",
      })),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    // When
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    // Then
    const alert = await screen.findByRole("alert")
    expect(within(alert).getByText(affectedPath)).toBeVisible()
    expect(within(alert).getAllByRole("listitem")).toHaveLength(2)
  })

  test("loads fail-closed settings and explains the minimum required paths", async () => {
    const api = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: emptySettings,
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    expect(await screen.findByRole("heading", { level: 1, name: "전체 라벨 수정" })).toBeVisible()
    expect(screen.getByRole("img", { name: "친절정육점 로고" })).toHaveAttribute(
      "src",
      "./brand/kind-meat-shop-wordmark.png",
    )
    expect(screen.getByRole("button", { name: "라벨 검증 및 수정" })).toBeDisabled()
    expect(
      screen
        .getByRole("button", { name: "라벨 검증 및 수정" })
        .compareDocumentPosition(screen.getByRole("heading", { name: "데이터 소스 준비 상태" })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(screen.getByRole("button", { name: "설정" })).toBeEnabled()
    const shellStatus = screen.getByText("파일 위치 설정 필요").closest<HTMLElement>(".nav-footer")
    if (shellStatus === null) {
      throw new Error("Expected shell status")
    }
    expect(within(shellStatus).getByText("설정 필요")).toBeVisible()
    expect(screen.queryByText("프로그램 준비됨")).not.toBeInTheDocument()
  })

  test("groups_the_validation_workflow_while_separating_run_action", async () => {
    const api = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: emptySettings,
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    const runAction = await screen.findByRole("button", { name: "라벨 검증 및 수정" })
    const readinessHeading = screen.getByRole("heading", { name: "데이터 소스 준비 상태" })
    const actionBlock = runAction.closest<HTMLElement>(".validation-action")
    const readinessPanel = readinessHeading.closest<HTMLElement>(".readiness-disclosure")
    const workflow = runAction.closest<HTMLElement>(".validation-workbench")

    if (actionBlock === null || readinessPanel === null || workflow === null) {
      throw new Error("Expected one workflow with separate action and readiness containers")
    }
    expect(screen.getByRole("button", { name: "전체 라벨 수정" })).toHaveAttribute(
      "aria-current",
      "page",
    )
    expect(screen.queryByRole("group", { name: "라벨 수정 범위" })).not.toBeInTheDocument()
    expect(workflow).toContainElement(readinessPanel)
    expect(workflow).toContainElement(actionBlock)
    expect(readinessPanel).not.toContainElement(runAction)
    expect(
      actionBlock.compareDocumentPosition(readinessPanel) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
  })

  test("allows_validation_without_an_employee_managed_archive_folder", async () => {
    const api = createDesktopApi({
      connection: { kind: "connected" },
      settings: {
        archiveDirectory: "",
        inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "shop2000",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { level: 1, name: "전체 라벨 수정" })
    const readiness = screen
      .getByRole("heading", { name: "데이터 소스 준비 상태" })
      .closest<HTMLElement>(".readiness-group")
    if (readiness === null) throw new Error("Expected readiness group")
    expect(within(readiness).queryByText("아카이브 폴더")).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "라벨 검증 및 수정" })).toBeEnabled(),
    )
    expect(api.chooseArchiveDirectory).not.toHaveBeenCalled()
  })

  test("navigates to settings, chooses the workbook and active folder, and persists them", async () => {
    const user = userEvent.setup()
    const snapshot: DesktopSnapshot = {
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: emptySettings,
    }
    const api = createDesktopApi(snapshot)
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { level: 1, name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "설정" }))
    const settingsFields = document.querySelector<HTMLElement>(".settings-fields")
    if (settingsFields === null) throw new Error("Expected settings fields")
    const chooseButtons = within(settingsFields).getAllByRole("button", { name: / 선택$/ })
    expect(chooseButtons).toHaveLength(2)
    for (const button of chooseButtons) await user.click(button)
    await user.type(screen.getByLabelText("MeatWatch 시스템 ID"), "shop2000")
    await user.click(screen.getByRole("checkbox", { name: "Windows 시작 시 자동 실행" }))
    await user.click(screen.getByRole("button", { name: "설정 저장" }))

    await waitFor(() =>
      expect(api.saveSettings).toHaveBeenCalledWith({
        archiveDirectory: "",
        inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "shop2000",
        openAtLogin: true,
        outputDirectory: "",
      }),
    )
    expect(api.chooseOutputDirectory).not.toHaveBeenCalled()
    expect(api.chooseArchiveDirectory).not.toHaveBeenCalled()
  })

  test("resets_the_mobile_page_position_when_navigating", async () => {
    const api = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: emptySettings,
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    document.documentElement.scrollTop = 65
    document.body.scrollTop = 65
    await userEvent.setup().click(screen.getByRole("button", { name: "설정" }))

    expect(document.documentElement.scrollTop).toBe(0)
    expect(document.body.scrollTop).toBe(0)
    expect(screen.getByRole("heading", { level: 1, name: "설정" })).toHaveFocus()
    expect(screen.getByRole("button", { name: "설정" })).toHaveAttribute("aria-current", "page")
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

    await screen.findByRole("heading", { level: 1, name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "설정" }))
    await user.click(screen.getByRole("button", { name: "라벨 폴더 선택" }))
    await user.click(screen.getByRole("button", { name: "설정 저장" }))

    await waitFor(() =>
      expect(api.saveSettings).toHaveBeenCalledWith({
        archiveDirectory: "",
        inventoryWorkbook: "",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "",
        openAtLogin: false,
        outputDirectory: "",
      }),
    )
  })

  test("shows the combined replacement list and the final file ledger", async () => {
    const user = userEvent.setup()
    const api = createDesktopApi({ connection: { kind: "connected" }, settings: emptySettings })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp scenario="notices" />)

    await screen.findByRole("heading", { name: "이번 작업 결과" })
    await user.click(screen.getByRole("button", { name: "전체 내역 보기" }))
    expect(
      screen.getByText(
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
    expect(screen.getByText("교체 필요")).toBeVisible()
    const summary = screen
      .getByRole("heading", { name: "이번 작업 결과" })
      .closest<HTMLElement>(".work-summary")
    if (summary === null) {
      throw new Error("Expected the work summary")
    }
    expect(within(summary).getByText("완료", { exact: true }).closest("li")).toHaveTextContent("3")
    expect(within(summary).getByText("확인 필요", { exact: true }).closest("li")).toHaveTextContent(
      "1",
    )
    expect(within(summary).queryByText(/아카이브/)).toBeNull()
    const ledger = screen.getByRole("list", { name: "라벨별 결과" })
    expect(within(ledger).getByRole("button", { name: /항정살500g/u })).toBeVisible()
    expect(within(ledger).getByRole("button", { name: /한우등심500g/u })).toBeVisible()
    expect(summary.compareDocumentPosition(ledger) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test("groups_verified_files_and_labels_each_history_source_in_the_detailed_ledger", async () => {
    const user = userEvent.setup()
    const api = createDesktopApi({ connection: { kind: "connected" }, settings: emptySettings })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp scenario="notices" />)

    await screen.findByRole("heading", { name: "이번 작업 결과" })
    const counts = screen.getByRole("list", { name: "처리 결과 수" })
    expect(within(counts).getByText("완료", { exact: true }).closest("li")).toHaveTextContent(
      "완료3",
    )
    await user.click(screen.getByText("이력번호 출처와 라벨 폴더"))
    expect(
      screen.getByText("라벨 번호 검증 사용", { selector: "dt" }).nextElementSibling,
    ).toHaveTextContent("2")
    await user.click(screen.getByRole("button", { name: "전체 내역 보기" }))
    const dialog = screen.getByRole("dialog", { name: "전체 내역" })
    await user.click(within(dialog).getByRole("button", { name: "완료 3" }))
    expect(within(dialog).getByRole("button", { name: "완료 3" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    const verified = within(dialog).getByRole("list", { name: "라벨별 결과" })
    expect(within(verified).getAllByRole("listitem")).toHaveLength(3)
    expect(
      within(verified).getByRole("button", { name: /수입삼겹살500g\(구이용\)/u }),
    ).toBeVisible()
    expect(within(verified).getByRole("button", { name: /가브리살500g\(구이용\)/u })).toBeVisible()
    expect(within(verified).getByText("관리대장 번호로 고쳤어요")).toBeVisible()
    expect(within(verified).getAllByText("라벨에 있던 번호를 확인해 고쳤어요")).toHaveLength(2)
  })

  test("hides_the_work_summary_before_the_first_run", async () => {
    const api = createDesktopApi({
      connection: { kind: "blocked", reason: "unconfigured" },
      settings: emptySettings,
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    expect(screen.getByRole("heading", { name: "이번 작업 요약" })).toBeVisible()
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

    await screen.findByRole("heading", { level: 1, name: "전체 라벨 수정" })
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
    const summary = screen
      .getByRole("heading", { name: "이번 작업 결과" })
      .closest<HTMLElement>(".work-summary")
    if (summary === null) throw new Error("Expected work summary section")
    expect(within(summary).getByText("완료", { exact: true }).closest("li")).toHaveTextContent("3")
    expect(screen.getByRole("heading", { name: "이번 작업 결과" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "수정을 마쳤습니다" })).toBeNull()
    expect(screen.getByText("수정을 마쳤습니다.", { selector: ".sr-only" })).toHaveAttribute(
      "role",
      "status",
    )
    await user.click(screen.getByRole("button", { name: "새 라벨 수정 시작" }))
    expect(screen.getByRole("button", { name: "라벨 검증 및 수정" })).toBeEnabled()
    expect(screen.getByRole("heading", { name: "이번 작업 요약" })).toBeVisible()
  })

  test("mapping_required_prompts_for_identity_then_reruns_with_saved_binding", async () => {
    const user = userEvent.setup()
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
    let runCount = 0
    const saveProductLink = vi.fn(async () => snapshot)
    const api: KindMeatDesktopApi = {
      ...createDesktopApi(snapshot),
      runValidation: vi.fn(async () => {
        runCount += 1
        return runCount === 1
          ? {
              kind: "mapping_required" as const,
              mappings: [
                {
                  candidates: [
                    { category: "수입 소고기", origin: "미국산", productName: "스지" },
                    { category: "수입 소고기", origin: "호주산", productName: "스지" },
                  ],
                  partName: "수입 스지",
                  relativePath: "수입 스지500g.lafx",
                  species: "unknown" as const,
                },
              ],
            }
          : completedResult
      }),
      saveProductLink,
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    expect(await screen.findByRole("heading", { name: "이 라벨은 어떤 상품인가요?" })).toBeVisible()

    await user.click(screen.getByRole("radio", { name: /수입 소고기 · 스지 · 미국산/u }))
    await user.click(screen.getByRole("button", { name: "연결하고 계속" }))

    expect(saveProductLink).toHaveBeenCalledWith({
      label: { partName: "수입 스지", relativePath: "수입 스지500g.lafx", species: "unknown" },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    })
    expect(api.runValidation).toHaveBeenCalledTimes(2)
    expect(await screen.findByRole("heading", { name: "이번 작업 결과" })).toBeVisible()
  })

  test("several_labels_to_link_are_asked_one_after_another_then_rerun_once", async () => {
    const user = userEvent.setup()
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
    const prompt = (partName: string, relativePath: string, productName: string) => ({
      candidates: [
        { category: "수입 소고기", origin: "미국산", productName },
        { category: "수입 소고기", origin: "호주산", productName },
      ],
      partName,
      relativePath,
      species: "unknown" as const,
    })
    let runCount = 0
    const saveProductLink = vi.fn(async () => snapshot)
    const api: KindMeatDesktopApi = {
      ...createDesktopApi(snapshot),
      runValidation: vi.fn(async () => {
        runCount += 1
        return runCount === 1
          ? {
              kind: "mapping_required" as const,
              mappings: [
                prompt("수입 스지", "수입 스지500g.lafx", "스지"),
                prompt("수입 사태", "수입 사태500g.lafx", "사태"),
              ],
            }
          : completedResult
      }),
      saveProductLink,
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    await user.click(await screen.findByRole("radio", { name: /수입 소고기 · 스지 · 미국산/u }))
    await user.click(screen.getByRole("button", { name: "연결하고 계속" }))
    // The second label is asked right away, without running the job again.
    await user.click(await screen.findByRole("radio", { name: /수입 소고기 · 사태 · 호주산/u }))
    await user.click(screen.getByRole("button", { name: "연결하고 계속" }))

    expect(saveProductLink).toHaveBeenCalledTimes(2)
    expect(await screen.findByRole("heading", { name: "이번 작업 결과" })).toBeVisible()
    expect(api.runValidation).toHaveBeenCalledTimes(2)
  })

  test("mapping_save_failure_stays_in_dialog_with_recovery_guidance", async () => {
    const user = userEvent.setup()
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
    const mappingRequired = {
      kind: "mapping_required" as const,
      mappings: [
        {
          candidates: [{ category: "수입 소고기", origin: "미국산", productName: "스지" }],
          partName: "수입 스지",
          relativePath: "수입 스지500g.lafx",
          species: "unknown" as const,
        },
      ],
    }
    const api: KindMeatDesktopApi = {
      ...createDesktopApi(snapshot),
      runValidation: vi.fn(async () => mappingRequired),
      saveProductLink: vi.fn(async () => {
        throw new Error("disk full")
      }),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    await user.click(await screen.findByRole("radio", { name: /수입 소고기 · 스지 · 미국산/u }))
    await user.click(screen.getByRole("button", { name: "연결하고 계속" }))

    const dialog = screen.getByRole("dialog", { name: "이 라벨은 어떤 상품인가요?" })
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "상품 연결 규칙을 저장하지 못했습니다",
    )
    expect(
      within(dialog).getByRole("radio", { name: /수입 소고기 · 스지 · 미국산/u }),
    ).toBeEnabled()
    expect(api.runValidation).toHaveBeenCalledTimes(1)
  })

  test("keeps_execution_available_while_connection_advice_is_pending", async () => {
    const snapshot: DesktopSnapshot = {
      connection: { kind: "checking" },
      settings: {
        archiveDirectory: "C:\\KindMeat\\Archive",
        inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
        labelFolder: "C:\\KindMeat\\Labels",
        meatWatchSystemId: "shop2000",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output",
      },
    }
    const api: KindMeatDesktopApi = {
      ...createDesktopApi(snapshot),
      getConnection: vi.fn(async () => new Promise<DesktopConnection>(() => {})),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "라벨 검증 및 수정" })).toBeEnabled(),
    )
  })

  test("allows_embedded_history_fallback_when_XLSX_is_not_selected", async () => {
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
    render(<ProductApp />)

    await user.click(await screen.findByRole("button", { name: "설정" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "예외 처리할 라벨 고르기" })).toBeEnabled(),
    )
    await user.click(screen.getByRole("button", { name: "전체 라벨 수정" }))
    const run = screen.getByRole("button", { name: "라벨 검증 및 수정" })
    expect(run).toBeEnabled()
    await user.click(run)
    expect(api.runValidation).toHaveBeenCalledOnce()
  })

  test("does_not_require_XLSX_when_the_source_root_is_a_cold_directory", async () => {
    const api = createDesktopApi({
      connection: { kind: "connected" },
      settings: {
        archiveDirectory: "C:\\KindMeat\\Archive",
        inventoryWorkbook: "",
        labelFolder: "C:\\KindMeat\\Labels\\냉장",
        meatWatchSystemId: "shop2000",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await waitFor(() => expect(api.listLabelFiles).toHaveBeenCalledOnce(), { timeout: 5_000 })
    expect(
      await screen.findByRole("button", { name: "라벨 검증 및 수정" }, { timeout: 5_000 }),
    ).toBeEnabled()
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

    await screen.findByRole("heading", { level: 1, name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "개별 라벨 수정" }))
    await user.click(screen.getByRole("button", { name: "개별 라벨 선택" }))
    await user.click(screen.getByText("데이터 소스"))
    expect(screen.getByText("선택하지 않으면 라벨에 적힌 기존 이력번호를 사용합니다")).toBeVisible()
    expect(screen.queryByText(/MeatWatch API가 연결되었습니다/u)).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    await waitFor(() =>
      expect(api.runValidation).toHaveBeenCalledWith({
        labelPath: "C:\\KindMeat\\Labels\\냉장\\등심500g.lafx",
        mode: "individual",
      }),
    )
  })

  test("shows only chosen exception files in settings", async () => {
    const user = userEvent.setup()
    const api: KindMeatDesktopApi = {
      ...createDesktopApi({
        connection: { kind: "connected" },
        settings: {
          archiveDirectory: "C:\\KindMeat\\Archive",
          inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
          labelFolder: "C:\\KindMeat\\Labels",
          meatWatchSystemId: "shop2000",
          openAtLogin: false,
          outputDirectory: "C:\\KindMeat\\Output",
        },
      }),
      chooseExcludedLabels: vi.fn(async () => ["냉장/등심500g.lafx"]),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    expect(screen.queryByRole("heading", { name: "예외 라벨" })).toBeNull()
    expect(screen.queryByText("아카이브 폴더")).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "설정" }))
    expect(await screen.findByRole("heading", { name: "예외 라벨" })).toBeVisible()
    expect(screen.queryByRole("list", { name: "예외 라벨 목록" })).toBeNull()
    expect(screen.getByText("직접 예외 처리한 라벨이 없어요.")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "예외 처리할 라벨 고르기" }))
    const exceptionList = await screen.findByRole("list", { name: "예외 라벨 목록" })
    expect(within(exceptionList).getAllByRole("listitem")).toHaveLength(1)
    expect(within(exceptionList).getByText("냉장/등심500g.lafx")).toBeVisible()
    expect(within(exceptionList).queryByRole("checkbox")).toBeNull()
    expect(within(exceptionList).queryByText("돼지고기/갈비살500g.lafx")).toBeNull()
    expect(screen.getByText("직접 예외 처리한 라벨 1개")).toBeVisible()

    await user.click(screen.getByRole("button", { name: "전체 라벨 수정" }))
    expect(screen.queryByRole("heading", { name: "예외 라벨" })).toBeNull()
    expect(screen.getByText("예외 라벨 1개는 이번 작업에서 빠져요.")).toBeVisible()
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
      chooseExcludedLabels: vi.fn(async () => ["냉장/등심500g.lafx"]),
      runValidation: vi.fn(
        async () =>
          new Promise<DesktopValidationResult>((resolve) => {
            finishValidation = resolve
          }),
      ),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "설정" }))
    await user.click(screen.getByRole("button", { name: "예외 처리할 라벨 고르기" }))
    expect(await screen.findByText("냉장/등심500g.lafx")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "전체 라벨 수정" }))
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    expect(screen.getByRole("button", { name: "개별 라벨 수정" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "설정" })).toBeDisabled()
    expect(api.runValidation).toHaveBeenCalledTimes(1)

    finishValidation?.(completedResult)
    await waitFor(() => {
      const summary = screen
        .getByRole("heading", { name: "이번 작업 결과" })
        .closest<HTMLElement>(".work-summary")
      if (summary === null) throw new Error("Expected work summary section")
      expect(within(summary).getByText("완료", { exact: true }).closest("li")).toHaveTextContent(
        "3",
      )
    })
    expect(screen.getByRole("button", { name: "설정" })).toBeEnabled()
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

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "설정" }))
    await user.click(screen.getByRole("checkbox", { name: "Windows 시작 시 자동 실행" }))
    await user.click(screen.getByRole("button", { name: "설정 저장" }))

    expect(screen.getByRole("button", { name: "전체 라벨 수정" })).toBeDisabled()
    expect(api.runValidation).not.toHaveBeenCalled()

    finishSave?.(configuredSnapshot)
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "전체 라벨 수정" })).toBeEnabled(),
    )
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

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "설정" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "예외 처리할 라벨 고르기" })).toBeEnabled(),
    )
    await user.click(screen.getByRole("button", { name: "전체 라벨 수정" }))
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    expect(screen.getByText("원본 라벨 폴더의 파일 목록이 바뀌었습니다.")).toBeVisible()
    expect(screen.getByRole("region", { name: "이번 작업 결과" })).toHaveAttribute(
      "data-empty",
      "true",
    )

    await user.click(screen.getByRole("button", { name: "설정" }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "예외 처리할 라벨 고르기" })).toBeEnabled(),
    )
    expect(screen.getByText("직접 예외 처리한 라벨이 없어요.")).toBeVisible()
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

    await screen.findByRole("heading", { level: 1, name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "개별 라벨 수정" }))
    await user.click(screen.getByRole("button", { name: "개별 라벨 선택" }))
    expect(screen.getByText("Labels › 냉장 › 등심500g.lafx")).toBeVisible()
    firstSession.unmount()

    render(<ProductApp />)
    await screen.findByRole("heading", { level: 1, name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "개별 라벨 수정" }))
    expect(screen.getByRole("button", { name: "개별 라벨 선택" })).toBeVisible()
    expect(screen.queryByText("Labels › 냉장 › 등심500g.lafx")).toBeNull()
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

    await screen.findByRole("heading", { level: 1, name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "개별 라벨 수정" }))
    await user.click(screen.getByRole("button", { name: "개별 라벨 선택" }))
    expect(
      screen.getByText(/API 연결은 실행할 때 다시 확인합니다/u, {
        selector: ".action-guidance",
      }),
    ).toBeVisible()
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

  test("localizes absolute paths and hides the Windows user directory", async () => {
    const user = userEvent.setup()
    const api = createDesktopApi({
      connection: { kind: "connected" },
      settings: {
        archiveDirectory: "C:\\Users\\minsu\\Documents\\Archive",
        inventoryWorkbook: "C:\\Users\\minsu\\Documents\\inventory.xlsx",
        labelFolder: "C:\\Users\\minsu\\Desktop\\Shop\\Labels",
        meatWatchSystemId: "shop2000",
        openAtLogin: false,
        outputDirectory: "C:\\Users\\minsu\\Downloads\\Output",
      },
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByText("데이터 소스"))
    expect(screen.getByText("바탕 화면 › Shop › Labels")).toBeVisible()
    expect(screen.getByText("문서 › inventory.xlsx")).toBeVisible()
    expect(screen.queryByText("다운로드 › Output")).not.toBeInTheDocument()
    expect(document.body).not.toHaveTextContent("C:\\Users")

    await user.click(screen.getByRole("button", { name: "설정" }))
    expect(screen.getByText("바탕 화면 › Shop › Labels")).toBeVisible()
    expect(screen.getByText("문서 › inventory.xlsx")).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "아카이브 폴더 다시 선택" }),
    ).not.toBeInTheDocument()
    expect(document.body).not.toHaveTextContent("C:\\Users")
  })

  test("opens output beef and pork folders only after completed validation", async () => {
    const user = userEvent.setup()
    const openFoldersName = "소고기·돼지고기 폴더 나란히 열기"
    const initialSnapshot: DesktopSnapshot = {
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
    const api = createDesktopApi(initialSnapshot)
    vi.mocked(api.getSnapshot)
      .mockResolvedValueOnce(initialSnapshot)
      .mockResolvedValue({
        ...initialSnapshot,
        completionHistory: [
          {
            archivedPath: null,
            completedAt: "2026-08-28T00:00:00.000Z",
            id: "completed-now",
            mode: "bulk",
            result: completedResult,
          },
        ],
      })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    expect(screen.queryByRole("button", { name: openFoldersName })).not.toBeInTheDocument()
    expect(
      screen.queryByText("원본 라벨을 비교할 수 있도록 두 폴더를 한 화면에 엽니다."),
    ).toBeNull()

    const runButton = screen.getByRole("button", { name: "라벨 검증 및 수정" })
    await waitFor(() => expect(runButton).toBeEnabled())
    await user.click(runButton)
    const openFolders = await screen.findByRole("button", { name: openFoldersName })
    expect(openFolders).toBeEnabled()
    await user.click(openFolders)

    expect(api.openSplitLabelFolders).toHaveBeenCalledTimes(1)
    expect(api.openSplitLabelFolders).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111")
    expect(await screen.findByText("총 1건")).toBeVisible()
    expect(screen.getByText("수정한 소고기·돼지고기 폴더를 나란히 열었습니다.")).toBeVisible()
  })

  test("hides_output_folder_action_until_validation_creates_output", async () => {
    const api = createDesktopApi({
      connection: { kind: "connected" },
      settings: {
        ...emptySettings,
        labelFolder: "C:\\KindMeat\\Labels",
        outputDirectory: "C:\\KindMeat\\Output",
      },
    })
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    expect(
      screen.queryByRole("button", { name: "소고기·돼지고기 폴더 나란히 열기" }),
    ).not.toBeInTheDocument()
  })

  test("hides_current_output_action_when_history_persistence_failed", async () => {
    const api: KindMeatDesktopApi = {
      ...createDesktopApi({
        connection: { kind: "connected" },
        settings: {
          archiveDirectory: "C:\\KindMeat\\Archive",
          inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
          labelFolder: "C:\\KindMeat\\Labels",
          meatWatchSystemId: "shop2000",
          openAtLogin: false,
          outputDirectory: "C:\\KindMeat\\Output",
        },
      }),
      runValidation: vi.fn(async () => {
        const { completionEntryId, ...result } = completedResult
        void completionEntryId
        return {
          ...result,
          historyPersistenceWarning: "완료 내역을 저장하지 못했습니다.",
        }
      }),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    await userEvent.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    expect(screen.queryByRole("button", { name: "소고기·돼지고기 폴더 나란히 열기" })).toBeNull()
    expect(await screen.findByRole("alert")).toHaveTextContent("완료 내역을 저장하지 못했습니다")
  })

  test("prevents duplicate output-folder launches while PowerShell is pending", async () => {
    const user = userEvent.setup()
    let finishOpening: ((result: DesktopSplitLabelFolderResult) => void) | undefined
    const api: KindMeatDesktopApi = {
      ...createDesktopApi({
        connection: { kind: "connected" },
        settings: {
          archiveDirectory: "C:\\KindMeat\\Archive",
          inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
          labelFolder: "C:\\KindMeat\\Labels",
          meatWatchSystemId: "shop2000",
          openAtLogin: false,
          outputDirectory: "C:\\KindMeat\\Output",
        },
      }),
      openSplitLabelFolders: vi.fn(
        () =>
          new Promise<DesktopSplitLabelFolderResult>((resolve) => {
            finishOpening = resolve
          }),
      ),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    const splitButton = screen.getByRole("button", {
      name: "소고기·돼지고기 폴더 나란히 열기",
    })
    await waitFor(() => expect(splitButton).toBeEnabled())
    await user.click(splitButton)

    expect(splitButton).toBeDisabled()
    expect(splitButton).toHaveTextContent("폴더 여는 중")
    await user.click(splitButton)
    expect(api.openSplitLabelFolders).toHaveBeenCalledTimes(1)

    finishOpening?.({ kind: "opened" })
    await waitFor(() =>
      expect(screen.getByText("수정한 소고기·돼지고기 폴더를 나란히 열었습니다.")).toBeVisible(),
    )
  })

  test("shows output-folder API failures inline", async () => {
    const user = userEvent.setup()
    const api: KindMeatDesktopApi = {
      ...createDesktopApi({
        connection: { kind: "connected" },
        settings: {
          archiveDirectory: "C:\\KindMeat\\Archive",
          inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
          labelFolder: "C:\\KindMeat\\Labels",
          meatWatchSystemId: "shop2000",
          openAtLogin: false,
          outputDirectory: "C:\\KindMeat\\Output",
        },
      }),
      openSplitLabelFolders: vi.fn(async () => ({
        kind: "unavailable" as const,
        message: "소고기와 돼지고기 폴더를 모두 찾을 수 없습니다.",
      })),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "소고기·돼지고기 폴더 나란히 열기" }),
      ).toBeEnabled(),
    )
    await user.click(screen.getByRole("button", { name: "소고기·돼지고기 폴더 나란히 열기" }))

    expect(screen.getByText("소고기와 돼지고기 폴더를 모두 찾을 수 없습니다.")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "개별 라벨 수정" }))
    expect(screen.getByText("소고기와 돼지고기 폴더를 모두 찾을 수 없습니다.")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "새 라벨 수정 시작" }))
    expect(screen.getByText("소고기와 돼지고기 폴더를 모두 찾을 수 없습니다.")).toBeVisible()
  })
})
