import { readFile } from "node:fs/promises"
import { render, screen, within } from "@testing-library/react"
import { readRendererStyles } from "./renderer-styles.ts"
import "@testing-library/jest-dom/vitest"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, test, vi } from "vitest"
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
  archivedCount: 1,
  completionEntryId: "11111111-1111-4111-8111-111111111111",
  splitFoldersAvailable: true,
  historySources: [
    { relativePath: "돼지고기/항정살500g.lafx", source: "xlsx" },
    { relativePath: "돼지고기/가브리살500g.lafx", source: "embedded" },
  ],
  editedCount: 2,
  failedFiles: [],
  kind: "completed",
  modifiedFiles: ["돼지고기/항정살500g.lafx", "돼지고기/가브리살500g.lafx"],
  outputPath: "C:\\KindMeat\\Output\\이력번호(라벨지)_26.09.01",
  replacementList: [
    {
      daysRemaining: 30,
      historyNumber: "917090000815",
      maximumExpiry: "2026-10-01",
      message: "꽃삼겹살(917090000815), 최대 소비기한 30일 남음",
      partName: "꽃삼겹살",
      practicalExpiry: "2026-09-24",
      severity: "warning",
    },
  ],
}

function createApi(overrides: Partial<KindMeatDesktopApi> = {}): KindMeatDesktopApi {
  return {
    chooseArchiveDirectory: vi.fn(async () => null),
    chooseExcludedLabels: vi.fn(async () => []),
    chooseIndividualLabel: vi.fn(async () => null),
    chooseInventoryWorkbook: vi.fn(async () => null),
    chooseLabelFolder: vi.fn(async () => null),
    chooseOutputDirectory: vi.fn(async () => null),
    getConnection: vi.fn(async () => configuredSnapshot.connection),
    getSnapshot: vi.fn(async () => configuredSnapshot),
    listLabelFiles: vi.fn(async () => ({
      kind: "loaded" as const,
      labelFolder: configuredSnapshot.settings.labelFolder,
      relativePaths: ["돼지고기/가브리살500g.lafx", "돼지고기/항정살500g.lafx"],
    })),
    openSplitLabelFolders: vi.fn(async () => ({ kind: "opened" as const })),
    runValidation: vi.fn(async () => completedResult),
    saveSettings: vi.fn(async (settings) => ({ ...configuredSnapshot, settings })),
    ...overrides,
  }
}

afterEach(() => {
  Reflect.deleteProperty(window, "kindMeatDesktop")
})

describe("requested 0.5.0 corrections", () => {
  test("uses_the_exact_product_name_in_visible_and_packaged_surfaces", async () => {
    const api = createApi()
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    expect(await screen.findByText("친절정육점 라벨 관리 프로그램")).toBeVisible()
    const html = await readFile("apps/desktop/index.html", "utf8")
    const packageManifest = JSON.parse(await readFile("package.json", "utf8")) as {
      readonly build: { readonly productName: string }
    }
    expect(html).toContain("<title>친절정육점 라벨 관리 프로그램</title>")
    expect(packageManifest.build.productName).toBe("친절정육점 라벨 관리 프로그램")
  })

  test("separates_bulk_and_individual_workflows_in_left_navigation", async () => {
    const user = userEvent.setup()
    const api = createApi()
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    const bulk = await screen.findByRole("button", { name: "전체 라벨 수정" })
    const individual = screen.getByRole("button", { name: "개별 라벨 수정" })
    expect(bulk).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("heading", { level: 1, name: "전체 라벨 수정" })).toBeVisible()
    expect(screen.queryByRole("group", { name: "라벨 수정 범위" })).not.toBeInTheDocument()

    await user.click(individual)
    expect(individual).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("heading", { level: 1, name: "개별 라벨 수정" })).toHaveFocus()
  })

  test("shows_the_active_folder_and_optional_workbook_without_separate_output_readiness", async () => {
    const api = createApi()
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    const heading = await screen.findByRole("heading", { name: "데이터 소스 준비 상태" })
    const readiness = heading.closest<HTMLElement>(".readiness-group")
    if (readiness === null) throw new Error("Expected readiness group")

    expect(readiness.querySelectorAll(".readiness-step")).toHaveLength(2)
    expect(within(readiness).queryByText("출력 폴더")).not.toBeInTheDocument()
    expect(within(readiness).queryByText("아카이브 폴더")).not.toBeInTheDocument()
    expect(within(readiness).queryByText("MeatWatch API")).not.toBeInTheDocument()
    expect(
      screen.queryByText("폴더를 확인한 뒤 수정 가능한 라벨을 모두 새 파일로 만듭니다."),
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/MeatWatch API가 연결되었습니다/u)).not.toBeInTheDocument()
    expect(
      screen.queryByText("준비가 끝났습니다. 버튼을 눌러 수정을 시작하세요."),
    ).not.toBeInTheDocument()
    for (const step of readiness.querySelectorAll<HTMLElement>(".readiness-step")) {
      const copyHeading = step.querySelector<HTMLElement>(".readiness-copy-heading")
      const state = step.querySelector<HTMLElement>(".readiness-state")
      expect(copyHeading).toContainElement(state)
      expect(state).toHaveAttribute("data-icon", "confirmed")
      expect(state).toHaveTextContent("선택 완료")
    }
  })

  test("keeps the run panel header free of stacked dividers and the summary full width", async () => {
    const user = userEvent.setup()
    const style = document.createElement("style")
    style.textContent = await readRendererStyles()
    document.head.append(style)
    const api = createApi()
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })

    try {
      render(<ProductApp />)
      const results = await screen.findByRole("region", { name: "이번 작업 결과" })
      expect(within(results).getByRole("heading", { name: "이번 작업 요약" })).toBeVisible()
      const workbench = screen
        .getByRole("heading", { name: "수정 범위와 준비 상태" })
        .closest<HTMLElement>(".validation-workbench")
      const rules = Array.from(style.sheet?.cssRules ?? []).filter(
        (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule,
      )
      const workbenchHeaderRule = rules.find(
        (rule) => rule.selectorText === ".validation-workbench-header",
      )
      const actionRule = rules.find(
        (rule) => rule.selectorText === ".validation-workbench .validation-action",
      )
      if (workbench === null || workbenchHeaderRule === undefined || actionRule === undefined) {
        throw new Error("Expected validation workbench structure")
      }
      expect(workbench).toContainElement(results)
      expect(workbenchHeaderRule.style.borderBottom).toBe("")
      expect(actionRule.style.borderTop).toBe("0px")

      await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
      await screen.findByRole("button", { name: "상세 보기" })
      const summaryPosition =
        screen
          .getByRole("region", { name: "이번 작업 결과" })
          .compareDocumentPosition(screen.getByRole("heading", { name: "수정 범위와 준비 상태" })) &
        Node.DOCUMENT_POSITION_FOLLOWING
      expect(summaryPosition).toBeTruthy()
      expect(
        getComputedStyle(screen.getByRole("region", { name: "이번 작업 결과" })).overflowY,
      ).not.toBe("auto")
    } finally {
      style.remove()
    }
  })

  test("puts_the_new_run_action_in_the_workbench_and_split_folders_at_sidebar_bottom", async () => {
    const api = createApi()
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp scenario="notices" />)

    const summaryHeading = await screen.findByRole("heading", { name: "이번 작업 요약" })
    const summary = summaryHeading.closest<HTMLElement>(".work-summary")
    if (summary === null) throw new Error("Expected work summary")
    expect(within(summary).queryByRole("button", { name: "새 라벨 수정 시작" })).toBeNull()
    expect(
      within(summary).queryByRole("button", { name: "소고기·돼지고기 폴더 나란히 열기" }),
    ).toBeNull()
    expect(screen.queryByRole("group", { name: "수정 완료 후 작업" })).toBeNull()
    expect(screen.getByRole("status", { name: "라벨 수정 완료" })).toBeVisible()
    expect(screen.getByRole("button", { name: "새 라벨 수정 시작" })).toBeVisible()
    expect(screen.queryByRole("button", { name: "새 검증 시작" })).toBeNull()
    const sidebar = screen.getByRole("complementary", { name: "주요 메뉴" })
    const splitFolders = within(sidebar).getByRole("button", {
      name: "소고기·돼지고기 폴더 나란히 열기",
    })
    const footer = sidebar.querySelector(".nav-footer")
    if (footer === null) throw new Error("Expected sidebar footer")
    expect(splitFolders.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    const details = screen.getByRole("button", { name: "상세 보기" })
    expect(details).toBeVisible()
    await userEvent.setup().click(details)
    expect(screen.getByText("교체 필요")).toBeVisible()
    expect(
      screen.queryByText(/이력번호를 바꾸지 않고 날짜만 수정한 라벨 \d+개가 있습니다/u),
    ).not.toBeInTheDocument()
  })

  test("keeps_completed_history_across_tabs_until_a_new_run_is_started", async () => {
    const user = userEvent.setup()
    const api = createApi()
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    await screen.findByRole("status", { name: "라벨 수정 완료" })

    await user.click(screen.getByRole("button", { name: "개별 라벨 수정" }))
    expect(screen.getByRole("heading", { name: "이번 작업 요약" })).toBeVisible()
    expect(screen.getByText("검증 완료", { selector: "dt" }).nextElementSibling).toHaveTextContent(
      "2",
    )

    await user.click(screen.getByRole("button", { name: "설정" }))
    expect(screen.getByRole("button", { name: "소고기·돼지고기 폴더 나란히 열기" })).toBeEnabled()

    await user.click(screen.getByRole("button", { name: "전체 라벨 수정" }))
    expect(screen.getByRole("heading", { name: "이번 작업 요약" })).toBeVisible()
    expect(screen.getByText("검증 완료", { selector: "dt" }).nextElementSibling).toHaveTextContent(
      "2",
    )

    await user.click(screen.getByRole("button", { name: "새 라벨 수정 시작" }))
    expect(screen.queryByRole("status", { name: "라벨 수정 완료" })).toBeNull()
    expect(screen.getByRole("button", { name: "라벨 검증 및 수정" })).toBeEnabled()
  })

  test("chooses_exclusion_files_in_a_native_dialog_and_keeps_them_visible", async () => {
    const user = userEvent.setup()
    const chooseExcludedLabels = vi.fn(async () => ["돼지고기/가브리살500g.lafx"])
    const api = {
      ...createApi(),
      chooseExcludedLabels,
    } as KindMeatDesktopApi
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "설정" }))
    await user.click(screen.getByRole("button", { name: "예외 파일 선택" }))

    expect(chooseExcludedLabels).toHaveBeenCalledOnce()
    const exceptionList = screen.getByRole("list", { name: "예외 파일 목록" })
    expect(within(exceptionList).getByText("돼지고기/가브리살500g.lafx")).toBeVisible()
    expect(within(exceptionList).queryByRole("checkbox")).toBeNull()
  })

  test("keeps_api_settings_in_normal_flow_and_save_action_last", async () => {
    const user = userEvent.setup()
    const style = document.createElement("style")
    style.textContent = await readRendererStyles()
    document.head.append(style)
    const api = createApi()
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })

    try {
      render(<ProductApp />)
      await screen.findByRole("heading", { name: "전체 라벨 수정" })
      await user.click(screen.getByRole("button", { name: "설정" }))

      const apiPanel = screen
        .getByRole("heading", { name: "이력 조회 설정" })
        .closest<HTMLElement>(".connection-panel")
      const exclusions = screen
        .getByRole("heading", { name: "예외 파일 등록" })
        .closest<HTMLElement>(".exclusion-label-list")
      const save = screen.getByRole("button", { name: "설정 저장" })
      if (apiPanel === null || exclusions === null) throw new Error("Expected settings panels")
      expect(getComputedStyle(apiPanel).position).toBe("static")
      expect(
        exclusions.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(apiPanel.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    } finally {
      style.remove()
    }
  })
})
