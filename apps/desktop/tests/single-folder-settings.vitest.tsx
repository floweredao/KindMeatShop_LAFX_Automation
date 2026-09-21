import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, test, vi } from "vitest"
import type {
  DesktopProductLinkPrompt,
  DesktopSettings,
  DesktopSnapshot,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { WorkspaceSettings } from "../src/components/WorkspaceSettings.tsx"
import { ProductApp } from "../src/ProductApp.tsx"
import { browserDesktopApi } from "../src/product-scenarios.ts"
import { SettingsView } from "../src/views/SettingsView.tsx"

afterEach(() => {
  Reflect.deleteProperty(window, "kindMeatDesktop")
})

test("saves a label folder without requesting separate output and archive folders", async () => {
  // Given
  const user = userEvent.setup()
  const savedSettings: DesktopSettings = {
    archiveDirectory: "",
    inventoryWorkbook: "",
    labelFolder: "",
    meatWatchSystemId: "",
    openAtLogin: false,
    outputDirectory: "",
  }
  const onSave = vi.fn()
  const onChoose = vi.fn()
  render(
    <SettingsView
      connection={{ kind: "connected" }}
      excludedLabelPaths={[]}
      feedback={null}
      labelList={{ kind: "idle" }}
      mtraceConnection={{ kind: "ready", source: "mtrace_domestic" }}
      onApiCredentialChange={vi.fn()}
      onChoose={onChoose}
      onChooseExcludedLabels={vi.fn()}
      onExcludedLabelRemove={vi.fn()}
      onOpenAtLoginChange={vi.fn()}
      onRefreshConnection={vi.fn()}
      onSave={onSave}
      savedSettings={savedSettings}
      saving={false}
      settings={{ ...savedSettings, labelFolder: "C:\\Store\\Labels" }}
    />,
  )

  // When
  await user.click(screen.getByRole("button", { name: "설정 저장" }))

  // Then
  expect(onSave).toHaveBeenCalledOnce()
  expect(onChoose).not.toHaveBeenCalled()
})

test("runs the active label folder without separate output or archive settings", async () => {
  // Given
  const user = userEvent.setup()
  const snapshot: DesktopSnapshot = {
    connection: { kind: "connected" },
    settings: {
      archiveDirectory: "",
      inventoryWorkbook: "",
      labelFolder: "C:\\Store\\Labels",
      meatWatchSystemId: "",
      openAtLogin: false,
      outputDirectory: "",
    },
  }
  const runValidation = vi.fn<KindMeatDesktopApi["runValidation"]>(async () => ({
    kind: "completed",
    archivedCount: 0,
    editedCount: 1,
    failedFiles: [],
    historySources: [{ relativePath: "소고기/등심.lafx", source: "embedded" }],
    modifiedFiles: ["소고기/등심.lafx"],
    outputPath: snapshot.settings.labelFolder,
    replacementList: [],
  }))
  const api: KindMeatDesktopApi = {
    ...browserDesktopApi,
    getSnapshot: async () => snapshot,
    getConnection: async () => ({ kind: "connected" }),
    listLabelFiles: async () => ({
      kind: "loaded",
      labelFolder: snapshot.settings.labelFolder,
      relativePaths: ["소고기/등심.lafx"],
    }),
    runValidation,
  }
  Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
  await act(async () => {
    render(<ProductApp />)
  })

  // When
  await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))

  // Then
  expect(runValidation).toHaveBeenCalledWith({
    mode: "bulk",
    excludedLabelPaths: [],
    listedLabelFolder: snapshot.settings.labelFolder,
    listedLabelPaths: ["소고기/등심.lafx"],
  })
})

test("lets an employee explicitly link a label with no saved product link", async () => {
  // Given
  const user = userEvent.setup()
  const relativePath = "소고기/수입 스지500g.lafx"
  const prompt: DesktopProductLinkPrompt = {
    relativePath,
    partName: "수입 스지",
    species: "beef",
    candidates: [{ category: "수입 소고기", productName: "스지", origin: "미국산" }],
  }
  const getProductLinkCandidates = vi.fn(async () => prompt)
  const onEditLink = vi.fn()
  render(
    <WorkspaceSettings
      api={{ ...browserDesktopApi, getProductLinkCandidates }}
      disabled={false}
      labelPaths={[relativePath]}
      onEditLink={onEditLink}
      onSnapshot={vi.fn()}
      workspace={{
        kind: "ready",
        enrolled: true,
        exclusions: [],
        labelFolder: "C:\\Store\\Labels",
        legacyMappings: [],
        migration: { available: false, previousWorkspace: null },
        productLinks: [],
        workspaceId: "0123456789abcdef0123456789abcdef",
      }}
    />,
  )

  // When
  await user.selectOptions(screen.getByRole("combobox", { name: "연결할 라벨" }), relativePath)
  await user.click(screen.getByRole("button", { name: "엑셀 상품 연결" }))

  // Then
  expect(getProductLinkCandidates).toHaveBeenCalledWith(relativePath)
  expect(onEditLink).toHaveBeenCalledWith(prompt)
})
