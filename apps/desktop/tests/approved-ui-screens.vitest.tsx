import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, test, vi } from "vitest"
import type {
  DesktopCompletedValidationResult,
  DesktopLedgerLabelMap,
  DesktopProductLinkPrompt,
  DesktopSnapshot,
  DesktopValidationRequest,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { ProductApp } from "../src/ProductApp.tsx"

const day = 24 * 60 * 60 * 1000
const activePath = "돼지고기/수입목살500g(구이용).lafx"
const oldPath = "소고기/부채살(미국산).lafx"
const manualPath = "소고기/선물세트 LA갈비.lafx"
const labelPaths = [activePath, oldPath, manualPath]
const nextRunNotice = /다음 검증 실행 때 반영돼요/u

function snapshotWith(
  exclusions: readonly { readonly registeredAt: string; readonly relativePath: string }[] = [],
): DesktopSnapshot {
  return {
    connection: { kind: "connected" },
    settings: {
      archiveDirectory: "",
      inventoryWorkbook: "C:\\Fixture\\관리대장.xlsx",
      labelFolder: "C:\\Fixture\\Labels",
      meatWatchSystemId: "fixture",
      mtraceServiceKey: "fixture-key",
      openAtLogin: false,
      outputDirectory: "",
    },
    workspace: {
      enrolled: true,
      exclusions: exclusions.map((entry) => ({ ...entry, workspaceId: "a".repeat(32) })),
      kind: "ready",
      labelFolder: "C:\\Fixture\\Labels",
      legacyMappings: [],
      migration: { available: false, previousWorkspace: null },
      productLinks: [],
      workspaceId: "a".repeat(32),
    },
  }
}

const completed: DesktopCompletedValidationResult = {
  archivedCount: 0,
  editedCount: 1,
  excludedLabelPaths: [manualPath],
  failedFiles: [
    {
      historyNumber: "803090008305",
      reason: "maximum_expiry_too_close",
      relativePath: "소고기/미국산소갈비살(미국산).lafx",
    },
    { reason: "history_number_other_product", relativePath: "돼지고기/수입 삼겹살500g.lafx" },
    {
      provider: "meatwatch_import",
      reason: "history_lookup_failed",
      relativePath: "돼지고기/왕목살500g(제육용).lafx",
    },
  ],
  historySources: [{ relativePath: activePath, source: "xlsx" }],
  kind: "completed",
  modifiedFiles: [activePath],
  outputPath: "C:\\Fixture\\Labels",
  replacementList: [],
}

function apiWith(overrides: Partial<KindMeatDesktopApi> = {}, snapshot = snapshotWith()) {
  const now = Date.now()
  return {
    chooseArchiveDirectory: vi.fn(async () => null),
    chooseExcludedLabels: vi.fn(async () => []),
    chooseIndividualLabel: vi.fn(async () => null),
    chooseInventoryWorkbook: vi.fn(async () => null),
    chooseLabelFolder: vi.fn(async () => null),
    chooseOutputDirectory: vi.fn(async () => null),
    getConnection: vi.fn(async () => ({ kind: "connected" as const })),
    getSnapshot: vi.fn(async () => snapshot),
    listLabelFiles: vi.fn(async () => ({
      kind: "loaded" as const,
      labelFolder: "C:\\Fixture\\Labels",
      labels: [
        { modifiedAt: new Date(now - day).toISOString(), relativePath: activePath },
        { modifiedAt: new Date(now - 90 * day).toISOString(), relativePath: oldPath },
        { modifiedAt: new Date(now - 2 * day).toISOString(), relativePath: manualPath },
      ],
      relativePaths: labelPaths,
    })),
    openSplitLabelFolders: vi.fn(async () => ({ kind: "opened" as const })),
    runValidation: vi.fn<KindMeatDesktopApi["runValidation"]>(async () => completed),
    saveExcludedLabels: vi.fn(async () => snapshot),
    saveLabelException: vi.fn(async () => snapshot),
    saveSettings: vi.fn(async (settings) => ({ ...snapshot, settings })),
    ...overrides,
  } satisfies KindMeatDesktopApi
}

async function mount(api: KindMeatDesktopApi) {
  Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
  await act(async () => {
    render(<ProductApp />)
  })
  return userEvent.setup()
}

afterEach(() => {
  Reflect.deleteProperty(window, "kindMeatDesktop")
})

describe("approved result, exception, matching, and product pick screens", () => {
  test("summary_counts_group_problems_into_actions_and_opens_a_filtered_ledger", async () => {
    const api = apiWith()
    const user = await mount(api)
    await user.click(await screen.findByRole("button", { name: "라벨 검증 및 수정" }))

    const counts = await screen.findByRole("list", { name: "처리 결과 수" })
    const [done, check, exception] = within(counts).getAllByRole("listitem")
    expect(done).toHaveTextContent(/완료\s*1/u)
    expect(check).toHaveTextContent(/확인 필요\s*3/u)
    expect(exception).toHaveTextContent(/예외 라벨\s*1/u)
    const actions = screen.getByRole("region", { name: "확인 필요 할 일" })
    expect(within(actions).getByText("새 이력번호 넣기")).toBeVisible()
    expect(within(actions).getByText("이력번호 확인하기")).toBeVisible()
    expect(
      within(actions).getByText("MeatWatch에서 답이 안 왔어요. 잠시 뒤 다시 돌리면 돼요."),
    ).toBeVisible()

    await user.click(screen.getByRole("button", { name: "새 이력번호 넣기 라벨 보기" }))
    const dialog = await screen.findByRole("dialog", { name: "전체 내역" })
    const rows = within(dialog).getByRole("list", { name: "라벨별 결과" })
    expect(within(rows).getAllByRole("listitem")).toHaveLength(1)
    const toggle = within(rows).getByRole("button", { expanded: false })
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(within(rows).getByText("803090008305")).toBeVisible()

    await user.click(within(dialog).getByRole("button", { name: /^완료/u }))
    expect(within(rows).getAllByRole("listitem")).toHaveLength(1)
    expect(within(rows).getByText("수입목살500g(구이용)")).toBeVisible()
    await user.click(within(dialog).getByRole("button", { name: "닫기" }))

    await user.click(screen.getByRole("button", { name: "다시 돌리기" }))
    expect(api.runValidation).toHaveBeenCalledTimes(2)
  })

  test("label_list_groups_only_manual_exceptions_and_asks_after_a_re_edit", async () => {
    const runValidation = vi.fn<KindMeatDesktopApi["runValidation"]>(async () => completed)
    const api = apiWith(
      { runValidation },
      snapshotWith([
        { registeredAt: new Date(Date.now() - 30 * day).toISOString(), relativePath: manualPath },
      ]),
    )
    const user = await mount(api)

    const exceptions = await screen.findByRole("region", { name: "예외 라벨" })
    await user.click(within(exceptions).getByRole("button", { name: /^예외 라벨/u }))
    await user.click(screen.getByRole("button", { name: /^쓰는 라벨/u }))
    expect(within(exceptions).getByText("선물세트 LA갈비")).toBeVisible()
    expect(within(exceptions).getByText(/^직접 예외 처리 · /u)).toBeVisible()
    expect(within(exceptions).queryByText("부채살(미국산)")).toBeNull()
    const active = screen.getByRole("region", { name: "쓰는 라벨" })
    expect(within(active).getByText("부채살(미국산)")).toBeVisible()
    expect(screen.queryByText(/60일/u)).toBeNull()
    expect(screen.getByText(/다시 쓸까요\?/u)).toBeVisible()

    await user.click(screen.getByRole("button", { name: "수입목살500g(구이용) 예외 처리" }))
    expect(api.saveExcludedLabels).toHaveBeenCalledWith([manualPath, activePath])
    await user.click(screen.getByRole("button", { name: "선물세트 LA갈비 예외 해제" }))
    expect(api.saveExcludedLabels).toHaveBeenLastCalledWith([])
    await user.click(screen.getByRole("button", { name: "예외 유지" }))
    expect(api.saveLabelException).toHaveBeenLastCalledWith({
      action: "keep_excluded",
      relativePath: manualPath,
    })
    expect(api.saveLabelException).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    const request = runValidation.mock.calls[0]?.[0] as Extract<
      DesktopValidationRequest,
      { readonly mode: "bulk" }
    >
    expect(request.excludedLabelPaths).toEqual([manualPath])
  })

  test("label_list_groups_start_collapsed_and_toggle_with_counts_visible", async () => {
    const api = apiWith(
      {},
      snapshotWith([
        { registeredAt: new Date(Date.now() - 30 * day).toISOString(), relativePath: manualPath },
      ]),
    )
    const user = await mount(api)

    for (const name of ["예외 라벨", "쓰는 라벨"]) {
      const group = await screen.findByRole("region", { name })
      const toggle = within(group).getByRole("button", { name: new RegExp(`^${name}`, "u") })
      expect(toggle).toHaveAttribute("aria-expanded", "false")
      expect(toggle).toHaveTextContent(/\d+개/u)
      expect(within(group).queryByRole("list")).toBeNull()
      await user.click(toggle)
      expect(toggle).toHaveAttribute("aria-expanded", "true")
      expect(within(group).getByRole("list")).toBeVisible()
      await user.click(toggle)
      expect(within(group).queryByRole("list")).toBeNull()
    }
    expect(screen.getByText(/다시 쓸까요\?/u)).toBeVisible()
  })

  test("product_pick_dialog_asks_each_label_in_turn_and_skips_into_the_rerun", async () => {
    const first: DesktopProductLinkPrompt = {
      candidateDetails: [
        {
          historyNumbers: ["803005407690"],
          identity: { category: "수입 소고기", origin: "미국산", productName: "스지" },
        },
      ],
      candidates: [
        { category: "수입 소고기", origin: "미국산", productName: "스지" },
        { category: "수입 소고기", origin: "호주산", productName: "스지" },
      ],
      partName: "수입 스지",
      relativePath: "소고기/수입 스지500g.lafx",
      species: "beef",
    }
    const second: DesktopProductLinkPrompt = {
      ...first,
      partName: "수입 사태",
      relativePath: "소고기/수입 사태500g.lafx",
    }
    const runValidation = vi
      .fn<KindMeatDesktopApi["runValidation"]>()
      .mockResolvedValueOnce({ kind: "mapping_required", mappings: [first, second] })
      .mockResolvedValue(completed)
    const api = apiWith({ runValidation, saveProductLink: vi.fn(async () => snapshotWith()) })
    const user = await mount(api)
    await user.click(await screen.findByRole("button", { name: "라벨 검증 및 수정" }))

    const dialog = await screen.findByRole("dialog", { name: "이 라벨은 어떤 상품인가요?" })
    expect(within(dialog).getByText("수입 스지500g.lafx")).toBeVisible()
    expect(within(dialog).getByText(/1 \/ 2/u)).toBeVisible()
    const link = within(dialog).getByRole("button", { name: "연결하고 계속" })
    expect(link).toBeDisabled()
    await user.click(within(dialog).getByRole("radio", { name: /수입 소고기 · 스지 · 미국산/u }))
    await user.click(link)
    expect(api.saveProductLink).toHaveBeenCalledWith({
      label: { partName: "수입 스지", relativePath: first.relativePath, species: "beef" },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    })

    const next = await screen.findByRole("dialog", { name: "이 라벨은 어떤 상품인가요?" })
    expect(within(next).getByText(/2 \/ 2/u)).toBeVisible()
    await user.click(within(next).getByRole("button", { name: "이 라벨 건너뛰기" }))
    await screen.findByRole("list", { name: "처리 결과 수" })
    expect(runValidation).toHaveBeenCalledTimes(2)
    const rerun = runValidation.mock.calls[1]?.[0] as Extract<
      DesktopValidationRequest,
      { readonly mode: "bulk" }
    >
    expect(rerun.excludedLabelPaths).toContain(second.relativePath)
    expect(rerun.excludedLabelPaths).not.toContain(first.relativePath)
    expect(screen.queryByText(nextRunNotice)).toBeNull()
  })

  test("removed_link_says_it_applies_on_the_next_run_and_runs_only_on_click", async () => {
    const linked = snapshotWith()
    const api = apiWith(
      { removeProductLink: vi.fn(async () => snapshotWith()) },
      {
        ...linked,
        workspace: {
          ...(linked.workspace as Extract<
            NonNullable<DesktopSnapshot["workspace"]>,
            { readonly kind: "ready" }
          >),
          productLinks: [
            {
              label: { partName: "수입목살", relativePath: activePath, species: "pork" },
              linkedAt: new Date().toISOString(),
              target: { category: "수입 돼지고기", origin: "칠레", productName: "수입 목살" },
              workspaceId: "a".repeat(32),
            },
          ],
        },
      },
    )
    const user = await mount(api)
    await user.click(await screen.findByRole("button", { name: "설정" }))
    expect(screen.queryByText(nextRunNotice)).toBeNull()

    await user.click(screen.getByRole("button", { name: "연결 해제" }))
    expect(api.removeProductLink).toHaveBeenCalledWith(activePath)
    expect(await screen.findByText(nextRunNotice)).toBeVisible()
    expect(api.runValidation).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: "지금 검증 실행" }))
    await screen.findByRole("list", { name: "처리 결과 수" })
    expect(api.runValidation).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(nextRunNotice)).toBeNull()
  })

  test("ledger_map_shows_links_filters_missing_and_hands_off_to_linking", async () => {
    const map: DesktopLedgerLabelMap = {
      kind: "ready",
      products: [
        {
          identity: { category: "수입 돼지고기", origin: "칠레", productName: "수입 목살" },
          relativePaths: [activePath],
        },
        {
          identity: { category: "수입 돼지고기", origin: "포르투갈", productName: "항정살" },
          relativePaths: [],
        },
      ],
      unlinkedLabels: [{ reason: "no_product", relativePath: "돼지고기/가브리살500g.lafx" }],
    }
    const prompt: DesktopProductLinkPrompt = {
      candidates: [{ category: "수입 돼지고기", origin: "스페인", productName: "가브리살" }],
      partName: "가브리살",
      relativePath: "돼지고기/가브리살500g.lafx",
      species: "pork",
    }
    const api = apiWith({
      getLedgerLabelMap: vi.fn(async () => map),
      getProductLinkCandidates: vi.fn(async () => prompt),
      saveProductLink: vi.fn(async () => snapshotWith()),
    })
    const user = await mount(api)

    await user.click(await screen.findByRole("button", { name: "관리대장 ↔ 라벨 연결" }))
    const dialog = await screen.findByRole("dialog", { name: "관리대장 ↔ 라벨 연결" })
    const rows = await within(dialog).findByRole("list", { name: "관리대장 상품과 연결된 라벨" })
    expect(within(rows).getByRole("list", { name: "수입 목살에 연결된 라벨" })).toHaveTextContent(
      "수입목살500g(구이용)",
    )
    expect(within(rows).getByText(/연결된 라벨 없음/u)).toBeVisible()

    await user.click(within(dialog).getByRole("button", { name: /연결 없음만/u }))
    expect(within(rows).queryByRole("list", { name: "수입 목살에 연결된 라벨" })).toBeNull()
    await user.click(within(rows).getByRole("button", { name: /가브리살500g/u }))

    expect(api.getProductLinkCandidates).toHaveBeenCalledWith("돼지고기/가브리살500g.lafx")
    const pick = await screen.findByRole("dialog", { name: "이 라벨은 어떤 상품인가요?" })
    expect(pick).toBeVisible()
    expect(screen.queryByRole("dialog", { name: "관리대장 ↔ 라벨 연결" })).toBeNull()

    await user.click(within(pick).getByRole("radio", { name: /가브리살 · 스페인/u }))
    await user.click(within(pick).getByRole("button", { name: "연결하기" }))
    const reopened = await screen.findByRole("dialog", { name: "관리대장 ↔ 라벨 연결" })
    await user.click(within(reopened).getByRole("button", { name: "닫기" }))
    expect(api.saveProductLink).toHaveBeenCalledOnce()
    expect(await screen.findByText(nextRunNotice)).toBeVisible()
    expect(screen.getByRole("button", { name: "지금 검증 실행" })).toBeEnabled()
    expect(api.runValidation).not.toHaveBeenCalled()
  })
})
