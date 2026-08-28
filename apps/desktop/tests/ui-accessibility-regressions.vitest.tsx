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
      dateOnlyLabels: [],
      editedCount: 0,
      failedFiles: [],
      kind: "completed" as const,
      modifiedFiles: [],
      outputPath: null,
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

  test("maps all date-only reasons and distinguishes excluded files", () => {
    render(
      <FileResultList
        dateOnlyLabels={[
          {
            kind: "cold_storage",
            partName: "등심",
            relativePath: "냉장/등심.lafx",
          },
          {
            kind: "missing_history_number",
            partName: "가브리살",
            relativePath: "돼지고기/가브리살.lafx",
            sourceRow: 18,
          },
          {
            kind: "not_in_inventory",
            partName: "안심",
            relativePath: "소고기/안심.lafx",
          },
        ]}
        failedFiles={[
          {
            reason: "invalid_source",
            relativePath: "돼지고기/수정제외.lafx",
          },
        ]}
        modifiedFiles={["냉장/등심.lafx", "돼지고기/가브리살.lafx", "소고기/안심.lafx"]}
      />,
    )

    expect(screen.getAllByText("냉장 라벨 · 날짜만 수정")).toHaveLength(1)
    expect(screen.getByText("이력번호 없음 · 날짜만 수정")).toBeVisible()
    expect(screen.getByText("이력번호 XLSX에 없음 · 날짜만 수정")).toBeVisible()
    const resultHeading = screen.getByRole("heading", { name: "이번 작업 파일 내역" })
    expect(resultHeading.closest("header")).toHaveTextContent(
      "수정 완료 및 날짜만 수정 파일은 출력 폴더에 만들었고, 수정 제외 파일은 만들지 않았습니다.",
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
    await user.clear(systemId)
    await user.type(systemId, "draft2000")
    await user.click(screen.getByRole("button", { name: "설정 저장" }))

    expect(screen.getByRole("button", { name: "이력번호 XLSX 다시 선택" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "라벨 폴더 다시 선택" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "출력 폴더 다시 선택" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "아카이브 폴더 다시 선택" })).toBeDisabled()
    expect(systemId).toBeDisabled()
    expect(screen.getByRole("checkbox", { name: "Windows 시작 시 자동 실행" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "연결 상태 새로 확인" })).toBeDisabled()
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
    await user.click(screen.getByRole("button", { name: "연결 상태 새로 확인" }))

    expect(getConnection).toHaveBeenCalledTimes(1)
    expect(getConnection).toHaveBeenCalledWith("draft2000")
    expect(screen.getByText("MeatWatch API 연결을 확인하고 있습니다")).toBeVisible()
    const checkingButton = screen.getByRole("button", { name: "연결 확인 중" })
    expect(checkingButton).toBeDisabled()
    expect(checkingButton).toHaveAttribute("aria-busy", "true")
    await user.click(checkingButton)
    expect(getConnection).toHaveBeenCalledTimes(1)

    finishRefresh?.({ kind: "connected" })
    await waitFor(() => expect(screen.getByText("이력 조회 준비됨")).toBeVisible())
  })
})
