import {
  act,
  render,
  renderHook,
  screen,
  waitForElementToBeRemoved,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, test, vi } from "vitest"
import type {
  DesktopSnapshot,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { HistoryChoiceDialog } from "../src/components/HistoryChoiceDialog.tsx"
import { HistoryCorrectionDialog } from "../src/components/HistoryCorrectionDialog.tsx"
import { ProductMappingDialog } from "../src/components/ProductMappingDialog.tsx"
import { ProductApp } from "../src/ProductApp.tsx"
import { useValidationWorkflow } from "../src/use-validation-workflow.ts"

const relativePath = "돼지고기/삼겹살500g.lafx"
const snapshot: DesktopSnapshot = {
  connection: { kind: "connected" },
  settings: {
    archiveDirectory: "/archive",
    inventoryWorkbook: "/inventory.xlsx",
    labelFolder: "/labels",
    meatWatchSystemId: "",
    openAtLogin: false,
    outputDirectory: "/output",
  },
  workspace: {
    kind: "ready",
    workspaceId: "a".repeat(32),
    enrolled: true,
    labelFolder: "/labels",
    legacyMappings: [],
    productLinks: [],
    migration: { available: false, previousWorkspace: null },
    exclusions: [
      { relativePath, registeredAt: "2026-09-13T00:00:00.000Z", workspaceId: "a".repeat(32) },
    ],
  },
}
const completed: DesktopValidationResult = {
  kind: "completed",
  archivedCount: 0,
  editedCount: 1,
  failedFiles: [],
  historySources: [],
  modifiedFiles: [relativePath],
  outputPath: "/output/daily",
  replacementList: [],
}
function apiFor(runValidation: KindMeatDesktopApi["runValidation"]): KindMeatDesktopApi {
  return {
    chooseArchiveDirectory: async () => null,
    chooseExcludedLabels: async () => [],
    chooseIndividualLabel: async () => null,
    chooseInventoryWorkbook: async () => null,
    chooseLabelFolder: async () => null,
    chooseOutputDirectory: async () => null,
    getConnection: async () => snapshot.connection,
    getSnapshot: async () => snapshot,
    listLabelFiles: async () => ({
      kind: "loaded",
      labelFolder: "/labels",
      relativePaths: [relativePath],
    }),
    openSplitLabelFolders: async () => ({ kind: "opened" }),
    runValidation,
    saveSettings: async () => snapshot,
  }
}
afterEach(() => {
  Reflect.deleteProperty(window, "kindMeatDesktop")
})

test("bulk correction is one label and retries preserve correction and exact history token", async () => {
  const prompt: DesktopValidationResult = {
    kind: "history_choice_required",
    message: "choose",
    items: [
      {
        relativePath,
        productMappingKey: "product",
        candidateHistoryNumbers: ["915047900063", "951089200145"],
        options: [
          {
            historyNumber: "915047900063",
            slaughterStartDate: "2026-09-01",
            slaughterEndDate: null,
          },
          {
            historyNumber: "951089200145",
            slaughterStartDate: "2026-09-01",
            slaughterEndDate: null,
          },
        ],
      },
    ],
  }
  const run = vi
    .fn<KindMeatDesktopApi["runValidation"]>()
    .mockResolvedValueOnce(prompt)
    .mockResolvedValue(completed)
  const api = apiFor(run)
  const { result } = renderHook(() => useValidationWorkflow({ api, initialResult: null, snapshot }))
  const correction = { relativePath, historyNumber: "915047900063" }
  await act(async () => {
    await result.current.runValidation(correction, true)
  })
  expect(run.mock.calls[0]?.[0]).toEqual({
    mode: "individual",
    labelPath: `/labels/${relativePath}`,
    historyCorrection: correction,
    exclusionOverride: true,
  })
  const choice = {
    relativePath,
    productMappingKey: "product",
    candidateHistoryNumbers: ["915047900063", "951089200145"],
    historyNumber: "915047900063",
  }
  await act(async () => {
    await result.current.resumeValidation([choice])
  })
  expect(run.mock.calls[1]?.[0]).toEqual({ ...run.mock.calls[0]?.[0], historyChoices: [choice] })
  expect(result.current.excludedLabelPaths).toEqual([relativePath])
})

test("unmatched dialog searches compatible identities and selects without row or history binding", async () => {
  const user = userEvent.setup()
  const onSelect = vi.fn()
  const target = { category: "돼지고기", productName: "삼겹살", origin: "국내산" }
  render(
    <ProductMappingDialog
      error={null}
      saving={false}
      onCancel={() => {}}
      onSelect={onSelect}
      mapping={{
        relativePath,
        partName: "삼겹살",
        normalizedName: "삼겹살",
        species: "pork",
        candidates: [
          target,
          ...["목살", "앞다리살", "갈비", "등심", "안심", "항정살"].map((productName) => ({
            category: "돼지고기",
            productName,
            origin: "국내산",
          })),
        ],
        candidateDetails: [{ identity: target, historyNumbers: ["915047900063"], sourceRows: [2] }],
      }}
    />,
  )
  const dialog = screen.getByRole("dialog")
  await user.type(within(dialog).getByRole("searchbox"), "삼겹")
  expect(
    within(dialog).queryByRole("radio", { name: /돼지고기 · 목살 · 국내산/u }),
  ).not.toBeInTheDocument()
  expect(within(dialog).getByText("915047900063")).toBeInTheDocument()
  await user.click(within(dialog).getByRole("radio", { name: /돼지고기 · 삼겹살 · 국내산/u }))
  await user.click(within(dialog).getByRole("button", { name: "연결하기" }))
  expect(onSelect).toHaveBeenCalledWith(target)
})

test("excluded correction requires checkbox consent and emits only a one-run override", async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  render(
    <HistoryCorrectionDialog
      error={null}
      initialRelativePath={relativePath}
      relativePaths={[relativePath]}
      excludedRelativePaths={[relativePath]}
      onCancel={() => {}}
      onEdit={() => {}}
      onSubmit={onSubmit}
      pending={false}
    />,
  )
  await user.type(screen.getByLabelText("새 이력번호"), "915047900063{Enter}")
  expect(onSubmit).not.toHaveBeenCalled()
  await user.click(screen.getByRole("checkbox"))
  await user.click(screen.getByRole("button", { name: "정정하고 검증 시작" }))
  expect(onSubmit).toHaveBeenCalledWith({ relativePath, historyNumber: "915047900063" }, true)
})

test("tie dialog requires a deliberate choice and returns the full unchanged candidate token", async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  const item = {
    relativePath,
    productMappingKey: "product",
    candidateHistoryNumbers: ["951089200145", "915047900063"],
    options: [
      { historyNumber: "951089200145", slaughterStartDate: "2026-09-01", slaughterEndDate: null },
      {
        historyNumber: "915047900063",
        slaughterStartDate: "2026-09-01",
        slaughterEndDate: "2026-09-02",
      },
    ],
  }
  render(
    <HistoryChoiceDialog items={[item]} pending={false} onCancel={() => {}} onSubmit={onSubmit} />,
  )
  const submit = screen.getByRole("button", { name: "선택하고 다시 검증" })
  expect(submit).toBeDisabled()
  await user.click(screen.getByRole("radio", { name: /915047900063/u }))
  await user.click(submit)
  expect(onSubmit).toHaveBeenCalledWith([
    {
      relativePath,
      productMappingKey: "product",
      candidateHistoryNumbers: item.candidateHistoryNumbers,
      historyNumber: "915047900063",
    },
  ])
})

test("saved exclusions are restored and removal persists without clearing other settings", async () => {
  const user = userEvent.setup()
  const saveExcludedLabels = vi.fn(async () => {
    if (snapshot.workspace?.kind !== "ready") throw new Error("Fixture workspace missing")
    return { ...snapshot, workspace: { ...snapshot.workspace, exclusions: [] } }
  })
  const api = { ...apiFor(async () => completed), saveExcludedLabels }
  Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
  render(<ProductApp />)
  await user.click(await screen.findByRole("button", { name: "설정" }))
  const remove = await screen.findByRole("button", { name: `${relativePath} 예외 해제` })
  const removed = waitForElementToBeRemoved(remove)
  await user.click(remove)
  await removed
  expect(saveExcludedLabels).toHaveBeenCalledWith([])
  expect(
    screen.queryByRole("button", { name: `${relativePath} 예외 해제` }),
  ).not.toBeInTheDocument()
})

test("historical output opens ordinary folder and its error remains visible without a current run", async () => {
  const user = userEvent.setup()
  const entryId = "11111111-1111-4111-8111-111111111111"
  const openOutputFolder = vi.fn(async () => ({
    kind: "unavailable" as const,
    message: "folder unavailable sentinel",
  }))
  const api = {
    ...apiFor(async () => completed),
    openOutputFolder,
    getSnapshot: async () => ({
      ...snapshot,
      completionHistory: [
        {
          id: entryId,
          completedAt: "2026-09-13T00:00:00.000Z",
          mode: "individual" as const,
          archivedPath: null,
          result: completed,
        },
      ],
    }),
  }
  Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
  render(<ProductApp />)
  await user.click(await screen.findByRole("button", { name: "라벨 폴더 열기" }))
  expect(openOutputFolder).toHaveBeenCalledWith(entryId)
  expect(await screen.findByText("folder unavailable sentinel")).toBeInTheDocument()
  await user.click(screen.getByRole("button", { name: "작업 상세 보기" }))
  expect(screen.getByRole("dialog")).toBeInTheDocument()
})
