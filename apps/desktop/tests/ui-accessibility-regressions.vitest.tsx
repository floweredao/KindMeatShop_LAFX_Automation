import { readFile } from "node:fs/promises"
import { render, screen, waitFor } from "@testing-library/react"
import "@testing-library/jest-dom/vitest"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, test, vi } from "vitest"
import type {
  DesktopConnection,
  DesktopSettings,
  DesktopSnapshot,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { FileResultList } from "../src/components/FileResultList.tsx"
import { FileSettingField } from "../src/components/FileSettingField.tsx"
import type { ValidationMode } from "../src/components/ValidationModeTabs.tsx"
import { ValidationModeTabs } from "../src/components/ValidationModeTabs.tsx"
import { ProductApp } from "../src/ProductApp.tsx"

const configuredSettings: DesktopSettings = {
  archiveDirectory: "C:\\KindMeat\\Archive",
  inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
  labelFolder: "C:\\KindMeat\\Labels",
  meatWatchSystemId: "saved2000",
  mtraceServiceKey: "saved-mtrace-key",
  openAtLogin: false,
  outputDirectory: "C:\\KindMeat\\Output",
}

function createDesktopApi(snapshot: DesktopSnapshot): KindMeatDesktopApi {
  return {
    chooseArchiveDirectory: vi.fn(async () => "C:\\KindMeat\\Archive"),
    chooseExcludedLabels: vi.fn(async () => []),
    chooseIndividualLabel: vi.fn(async () => "C:\\KindMeat\\Labels\\냉장\\등심500g.lafx"),
    chooseInventoryWorkbook: vi.fn(async () => "C:\\KindMeat\\inventory.xlsx"),
    chooseLabelFolder: vi.fn(async () => "C:\\KindMeat\\Labels"),
    chooseOutputDirectory: vi.fn(async () => "C:\\KindMeat\\Output"),
    getConnection: vi.fn(async (_meatWatchSystemId: string) => snapshot.connection),
    getSnapshot: vi.fn(async () => snapshot),
    listLabelFiles: vi.fn(async () => ({
      kind: "loaded" as const,
      labelFolder: snapshot.settings.labelFolder,
      relativePaths: ["냉장/등심500g.lafx"],
    })),
    openSplitLabelFolders: vi.fn(async () => ({ kind: "opened" as const })),
    runValidation: vi.fn(async () => ({
      archivedCount: 0,
      editedCount: 1,
      failedFiles: [],
      historySources: [{ relativePath: "냉장/등심500g.lafx", source: "xlsx" as const }],
      kind: "completed" as const,
      modifiedFiles: ["냉장/등심500g.lafx"],
      outputPath: "C:\\KindMeat\\Output\\이력번호(라벨지)_26.08.28",
      replacementList: [],
    })),
    saveSettings: vi.fn(async (settings) => ({ ...snapshot, settings })),
  }
}

function ControlledValidationMode() {
  const [mode, setMode] = useState<ValidationMode>("bulk")
  return <ValidationModeTabs mode={mode} onChange={setMode} />
}

afterEach(() => {
  Reflect.deleteProperty(window, "kindMeatDesktop")
})

describe("UI and accessibility regressions", () => {
  test("shows_separate_import_and_domestic_readiness_surfaces", async () => {
    const user = userEvent.setup()
    const snapshot: DesktopSnapshot = {
      connection: { kind: "connected" },
      settings: configuredSettings,
    }
    const api = createDesktopApi(snapshot)
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "설정" }))

    expect(screen.getByRole("heading", { name: "MeatWatch (수입 이력)" })).toBeVisible()
    expect(screen.getByRole("heading", { name: "Mtrace (국내 이력)" })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "이력 조회 API" })).toBeNull()
  })

  test("keeps_mtrace_unavailable_even_when_meatwatch_is_ready", async () => {
    const user = userEvent.setup()
    const snapshot: DesktopSnapshot = {
      connection: { kind: "checking" },
      settings: configuredSettings,
    }
    const checkSourceConnection = vi.fn(async (request) =>
      request.source === "meatwatch_import"
        ? { kind: "ready" as const, source: request.source }
        : {
            kind: "unavailable" as const,
            reason: "network_failure" as const,
            source: request.source,
          },
    )
    const api: KindMeatDesktopApi = {
      ...createDesktopApi(snapshot),
      checkSourceConnection,
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "설정" }))

    expect(await screen.findByText("이력 조회 준비됨")).toBeVisible()
    expect(screen.getByLabelText("Mtrace OpenAPI 인증키")).toHaveAttribute(
      "aria-describedby",
      "mtrace-service-key-hint",
    )
    expect(screen.getByLabelText("Mtrace OpenAPI 인증키")).toHaveAttribute("type", "password")
    expect(screen.getByLabelText("Mtrace OpenAPI 인증키")).toHaveAttribute("maxlength", "300")
    expect(document.getElementById("mtrace-service-key-hint")).toHaveTextContent(
      "축산물이력제 오픈서비스 인증키 받기 화면에 표시된 API-KEY를 그대로 붙여 넣으세요.",
    )
    expect(document.querySelector('[data-source="mtrace_domestic"]')).toHaveAttribute(
      "data-mode",
      "network_failure",
    )
    expect(checkSourceConnection).toHaveBeenCalledWith({
      serviceKey: "saved-mtrace-key",
      source: "mtrace_domestic",
    })
  })

  test("keeps_mtrace_ready_when_meatwatch_check_rejects", async () => {
    const user = userEvent.setup()
    const snapshot: DesktopSnapshot = {
      connection: { kind: "checking" },
      settings: configuredSettings,
    }
    const api: KindMeatDesktopApi = {
      ...createDesktopApi(snapshot),
      checkSourceConnection: vi.fn(async (request) => {
        if (request.source === "meatwatch_import") {
          throw new TypeError("MeatWatch IPC unavailable")
        }
        return { kind: "ready" as const, source: request.source }
      }),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "설정" }))

    await waitFor(() => {
      expect(document.querySelector('[data-source="mtrace_domestic"]')).toHaveAttribute(
        "data-mode",
        "connected",
      )
    })
  })

  test("checks_the_draft_mtrace_key_without_displaying_it", async () => {
    const user = userEvent.setup()
    const snapshot: DesktopSnapshot = {
      connection: { kind: "connected" },
      settings: configuredSettings,
    }
    const checkSourceConnection = vi.fn(async (request) => ({
      kind: "ready" as const,
      source: request.source,
    }))
    const api: KindMeatDesktopApi = {
      ...createDesktopApi(snapshot),
      checkSourceConnection,
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "설정" }))
    const keyInput = screen.getByLabelText("Mtrace OpenAPI 인증키")
    expect(keyInput).toHaveAttribute("type", "password")
    await user.clear(keyInput)
    await user.type(keyInput, "draft-mtrace-key")
    checkSourceConnection.mockClear()
    await user.click(screen.getByRole("button", { name: "이력 조회 연결 확인" }))

    await waitFor(() =>
      expect(checkSourceConnection).toHaveBeenCalledWith({
        serviceKey: "draft-mtrace-key",
        source: "mtrace_domestic",
      }),
    )
  })

  test("shows the generated output folder after validation completes", async () => {
    render(<ProductApp scenario="notices" />)

    expect(await screen.findByText("생성 폴더")).toBeVisible()
    expect(screen.getByText("KindMeat › Output › 이력번호(라벨지)_26.08.17")).toBeVisible()
  })

  test("renders completed state as status instead of an inert action", async () => {
    const user = userEvent.setup()
    const snapshot: DesktopSnapshot = {
      connection: { kind: "connected" },
      settings: configuredSettings,
    }
    const api = createDesktopApi(snapshot)
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)
    await screen.findByRole("heading", { name: "전체 라벨 수정" })

    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

    const status = await screen.findByRole("status", { name: "라벨 수정 완료" })
    expect(status).toHaveTextContent("라벨 수정 완료")
    expect(screen.queryByRole("button", { name: "수정을 마쳤습니다" })).toBeNull()
    expect(screen.queryByText("이력 조회 준비됨")).toBeNull()
    expect(screen.getByRole("button", { name: "새 라벨 수정 시작" })).toBeVisible()
  })

  test("names every path picker with its field label", () => {
    render(
      <>
        <FileSettingField
          fieldId="inventory"
          kind="workbook"
          label="이력번호 XLSX"
          onChoose={vi.fn()}
          path=""
          state="empty"
        />
        <FileSettingField
          fieldId="labels"
          kind="folder"
          label="라벨 폴더"
          onChoose={vi.fn()}
          path=""
          state="empty"
        />
        <FileSettingField
          fieldId="output"
          kind="folder"
          label="출력 폴더"
          onChoose={vi.fn()}
          path=""
          state="empty"
        />
        <FileSettingField
          fieldId="archive"
          kind="folder"
          label="아카이브 폴더"
          onChoose={vi.fn()}
          path="C:\\KindMeat\\Archive"
          state="selected"
        />
      </>,
    )

    expect(screen.getByRole("button", { name: "이력번호 XLSX 선택" })).toBeVisible()
    expect(screen.getByRole("button", { name: "라벨 폴더 선택" })).toBeVisible()
    expect(screen.getByRole("button", { name: "출력 폴더 선택" })).toBeVisible()
    expect(screen.getByRole("button", { name: "아카이브 폴더 다시 선택" })).toBeVisible()
  })

  test("moves radio focus and selection with ArrowRight", async () => {
    const user = userEvent.setup()
    render(<ControlledValidationMode />)

    const bulk = screen.getByRole("radio", { name: /전체 라벨 수정/ })
    const individual = screen.getByRole("radio", { name: /개별 라벨 수정/ })
    bulk.focus()
    await user.keyboard("{ArrowRight}")

    expect(individual).toHaveFocus()
    expect(individual).toBeChecked()
    expect(bulk).not.toBeChecked()
  })

  test("does not size the app shell with the scrollbar-inclusive viewport", async () => {
    const css = await readFile("apps/desktop/src/styles/components.css", "utf8")

    expect(css).not.toMatch(/\.app-shell\s*\{[^}]*width:\s*100vw/su)
  })

  test("groups_verified_history_sources_and_distinguishes_excluded_files", () => {
    render(
      <FileResultList
        failedFiles={[
          {
            reason: "invalid_source",
            relativePath: "돼지고기/수정제외.lafx",
          },
        ]}
        historySources={[
          { relativePath: "냉장/등심.lafx", source: "embedded" },
          { relativePath: "돼지고기/가브리살.lafx", source: "adoption" },
          { relativePath: "소고기/안심.lafx", source: "xlsx" },
        ]}
        modifiedFiles={[
          "냉장/등심.lafx",
          "돼지고기/가브리살.lafx",
          "소고기/안심.lafx",
          "수입/출처미확인.lafx",
        ]}
      />,
    )

    expect(screen.getByRole("heading", { name: /검증 완료 4/ })).toBeVisible()
    expect(screen.getByText("XLSX 확인")).toBeVisible()
    expect(screen.getByText("앱 정정·직원 확인")).toBeVisible()
    expect(screen.getByText("라벨 번호 검증")).toBeVisible()
    expect(screen.getByText("검증 출처 확인 필요")).toBeVisible()
    const resultHeading = screen.getByRole("heading", { name: "이번 작업 파일 내역" })
    expect(resultHeading.closest("header")).toHaveTextContent(
      "API 검증과 도축일 계산을 통과한 파일은 출력 폴더에 만들었고, 수정 제외 파일은 만들지 않았습니다.",
    )
    expect(
      screen.queryByText("원본은 그대로 두고 아래 파일만 출력 폴더에 만들었습니다."),
    ).toBeNull()
  })

  test("locks every settings input while a save is pending", async () => {
    const user = userEvent.setup()
    const snapshot: DesktopSnapshot = {
      connection: { kind: "connected" },
      settings: configuredSettings,
    }
    let finishSave: ((nextSnapshot: DesktopSnapshot) => void) | undefined
    const api: KindMeatDesktopApi = {
      ...createDesktopApi(snapshot),
      saveSettings: vi.fn(
        () =>
          new Promise<DesktopSnapshot>((resolve) => {
            finishSave = resolve
          }),
      ),
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await screen.findByRole("heading", { name: "전체 라벨 수정" })
    await user.click(screen.getByRole("button", { name: "설정" }))
    const systemId = screen.getByLabelText("MeatWatch 시스템 ID")
    const mtraceKey = screen.getByLabelText("Mtrace OpenAPI 인증키")
    await user.clear(systemId)
    await user.type(systemId, "draft2000")
    await user.click(screen.getByRole("button", { name: "설정 저장" }))

    expect(screen.getByRole("button", { name: "이력번호 XLSX 다시 선택" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "라벨 폴더 다시 선택" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "출력 폴더 다시 선택" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "아카이브 폴더 다시 선택" })).toBeDisabled()
    expect(systemId).toBeDisabled()
    expect(mtraceKey).toBeDisabled()
    expect(screen.getByRole("checkbox", { name: "Windows 시작 시 자동 실행" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "이력 조회 연결 확인" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "예외 파일 선택" })).toBeDisabled()

    finishSave?.({
      connection: { kind: "checking" },
      settings: { ...configuredSettings, meatWatchSystemId: "draft2000" },
    })
    await waitFor(() => expect(screen.getByText("설정을 저장했습니다.")).toBeVisible())
  })

  test("checks the draft system ID once and exposes checking state", async () => {
    const user = userEvent.setup()
    const snapshot: DesktopSnapshot = {
      connection: { kind: "connected" },
      settings: configuredSettings,
    }
    let finishRefresh: ((connection: DesktopConnection) => void) | undefined
    const getConnection = vi
      .fn<KindMeatDesktopApi["getConnection"]>()
      .mockResolvedValueOnce({ kind: "connected" })
      .mockImplementationOnce(
        () =>
          new Promise<DesktopConnection>((resolve) => {
            finishRefresh = resolve
          }),
      )
    const api: KindMeatDesktopApi = {
      ...createDesktopApi(snapshot),
      getConnection,
    }
    Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
    render(<ProductApp />)

    await waitFor(() => expect(getConnection).toHaveBeenCalledWith("saved2000"))
    getConnection.mockClear()
    await user.click(screen.getByRole("button", { name: "설정" }))
    const systemId = screen.getByLabelText("MeatWatch 시스템 ID")
    await user.clear(systemId)
    await user.type(systemId, "draft2000")
    await user.click(screen.getByRole("button", { name: "이력 조회 연결 확인" }))

    expect(getConnection).toHaveBeenCalledTimes(1)
    expect(getConnection).toHaveBeenCalledWith("draft2000")
    expect(document.querySelector('[data-source="meatwatch_import"]')).toHaveAttribute(
      "data-mode",
      "checking",
    )
    expect(document.querySelector('[data-source="mtrace_domestic"]')).toHaveAttribute(
      "data-mode",
      "checking",
    )
    const checkingButton = screen.getByRole("button", { name: "이력 조회 확인 중" })
    expect(checkingButton).toBeDisabled()
    expect(checkingButton).toHaveAttribute("aria-busy", "true")
    await user.click(checkingButton)
    expect(getConnection).toHaveBeenCalledTimes(1)

    finishRefresh?.({ kind: "connected" })
    await waitFor(() => expect(screen.getByText("이력 조회 준비됨")).toBeVisible())
  })
})
