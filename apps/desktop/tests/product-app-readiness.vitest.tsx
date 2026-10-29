import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, test, vi } from "vitest"
import type {
  DesktopProductLinkPrompt,
  DesktopSnapshot,
  DesktopSourceConnection,
  DesktopSourceConnectionRequest,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { ProductApp } from "../src/ProductApp.tsx"

const mapping: DesktopProductLinkPrompt = {
  candidates: [{ category: "수입 소고기", origin: "미국산", productName: "스지" }],
  partName: "수입 스지",
  relativePath: "수입 스지500g.lafx",
  species: "unknown",
}
const completed: DesktopValidationResult = {
  archivedCount: 0,
  editedCount: 1,
  failedFiles: [],
  historySources: [],
  kind: "completed",
  modifiedFiles: [mapping.relativePath],
  outputPath: "C:\\Fixture\\Output",
  replacementList: [],
}
// Main-process snapshots deliberately do not contain settled API readiness.
const snapshot: DesktopSnapshot = {
  connection: { kind: "checking" },
  settings: {
    archiveDirectory: "C:\\Fixture\\Archive",
    inventoryWorkbook: "C:\\Fixture\\inventory.xlsx",
    labelFolder: "C:\\Fixture\\Labels",
    meatWatchSystemId: "fixture",
    mtraceServiceKey: "fixture-key",
    openAtLogin: false,
    outputDirectory: "C:\\Fixture\\Output",
  },
  workspace: {
    enrolled: true,
    exclusions: [],
    kind: "ready",
    labelFolder: "C:\\Fixture\\Labels",
    legacyMappings: [],
    migration: { available: false, previousWorkspace: null },
    productLinks: [
      {
        label: mapping,
        linkedAt: "2026-09-21T00:00:00Z",
        target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
        workspaceId: "fixture-workspace",
      },
    ],
    workspaceId: "fixture-workspace",
  },
}

function createChecks() {
  const meatwatch = Promise.withResolvers<DesktopSourceConnection>()
  const mtrace = Promise.withResolvers<DesktopSourceConnection>()
  return {
    meatwatch,
    mtrace,
    check: (request: DesktopSourceConnectionRequest) =>
      request.source === "meatwatch_import" ? meatwatch.promise : mtrace.promise,
  }
}

function createFixture() {
  const checks = createChecks()
  const api = {
    checkSourceConnection: vi.fn(checks.check),
    chooseArchiveDirectory: vi.fn(async () => null),
    chooseExcludedLabels: vi.fn(async () => [mapping.relativePath]),
    chooseIndividualLabel: vi.fn(async () => null),
    chooseInventoryWorkbook: vi.fn(async () => null),
    chooseLabelFolder: vi.fn(async () => null),
    chooseOutputDirectory: vi.fn(async () => null),
    getConnection: vi.fn(async () => ({ kind: "connected" as const })),
    getProductLinkCandidates: vi.fn(async () => mapping),
    getSnapshot: vi.fn(async () => snapshot),
    listLabelFiles: vi.fn(async () => ({
      kind: "loaded" as const,
      labelFolder: snapshot.settings.labelFolder,
      relativePaths: [mapping.relativePath],
    })),
    openSplitLabelFolders: vi.fn(async () => ({ kind: "opened" as const })),
    removeProductLink: vi.fn(async () => snapshot),
    runValidation: vi.fn<KindMeatDesktopApi["runValidation"]>(async () => ({
      kind: "mapping_required",
      mappings: [mapping],
    })),
    saveExcludedLabels: vi.fn(async () => snapshot),
    saveProductLink: vi.fn(async () => snapshot),
    saveSettings: vi.fn<KindMeatDesktopApi["saveSettings"]>(async (settings) => ({
      ...snapshot,
      settings,
    })),
  } satisfies KindMeatDesktopApi
  return { api, checks }
}

async function mount(api: KindMeatDesktopApi) {
  Object.defineProperty(window, "kindMeatDesktop", { configurable: true, value: api })
  await act(async () => {
    render(<ProductApp />)
  })
  return userEvent.setup()
}

async function settle(checks: ReturnType<typeof createChecks>) {
  await act(async () => {
    checks.meatwatch.resolve({ kind: "ready", source: "meatwatch_import" })
    checks.mtrace.resolve({ kind: "ready", source: "mtrace_domestic" })
    await Promise.all([checks.meatwatch.promise, checks.mtrace.promise])
  })
}

function banner(source: DesktopSourceConnectionRequest["source"]) {
  const element = [...screen.queryAllByRole("status"), ...screen.queryAllByRole("alert")].find(
    (candidate) => candidate.getAttribute("data-source") === source,
  )
  if (element === undefined) throw new Error(`Missing provider banner: ${source}`)
  return element
}

function expectReady() {
  expect(banner("meatwatch_import")).toHaveAttribute("data-mode", "connected")
  expect(banner("mtrace_domestic")).toHaveAttribute("data-mode", "connected")
  expect(screen.getByRole("button", { name: "이력 조회 연결 확인" })).toBeEnabled()
}

afterEach(() => {
  Reflect.deleteProperty(window, "kindMeatDesktop")
})

describe("ProductApp renderer readiness lifecycle", () => {
  test.each([
    ["meatwatch_import", "ready"],
    ["mtrace_domestic", "ready"],
    ["meatwatch_import", "rejected"],
    ["mtrace_domestic", "rejected"],
  ] as const)("settles %s independently when its check is %s", async (source, outcome) => {
    // Given: both checks are pending in the actual component.
    const { api, checks } = createFixture()
    const user = await mount(api)
    await user.click(screen.getByRole("button", { name: "설정" }))
    const selected = source === "meatwatch_import" ? checks.meatwatch : checks.mtrace

    // When: only one provider completes; no timer or second-provider completion is needed.
    await act(async () => {
      if (outcome === "ready") selected.resolve({ kind: "ready", source })
      else selected.reject(new Error("fixture network failure"))
      await selected.promise.catch((error: unknown) => error)
    })

    // Then
    expect(banner(source)).toHaveAttribute(
      "data-mode",
      outcome === "ready" ? "connected" : "network_failure",
    )
    expect(
      banner(source === "meatwatch_import" ? "mtrace_domestic" : "meatwatch_import"),
    ).toHaveAttribute("data-mode", "checking")
    expect(api.checkSourceConnection).toHaveBeenCalledTimes(2)
  })

  test.each(["mapping", "completion", "exclusions", "workspace"] as const)(
    "retains settled readiness when a %s snapshot arrives",
    async (refresh) => {
      // Given
      const { api, checks } = createFixture()
      if (refresh === "completion") api.runValidation.mockResolvedValue(completed)
      const user = await mount(api)
      await settle(checks)
      await user.click(screen.getByRole("button", { name: "설정" }))
      expectReady()

      // When
      switch (refresh) {
        case "mapping":
          await user.click(screen.getByRole("button", { name: "연결 변경" }))
          await user.click(screen.getByRole("radio", { name: /수입 소고기 · 스지 · 미국산/u }))
          await user.click(screen.getByRole("button", { name: "연결하기" }))
          expect(api.saveProductLink).toHaveBeenCalledOnce()
          expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
          break
        case "completion":
          await user.click(screen.getByRole("button", { name: "전체 라벨 수정" }))
          await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
          expect(api.getSnapshot).toHaveBeenCalledTimes(2)
          await user.click(screen.getByRole("button", { name: "설정" }))
          break
        case "exclusions":
          await user.click(screen.getByRole("button", { name: "예외 처리할 라벨 고르기" }))
          expect(api.saveExcludedLabels).toHaveBeenCalledWith([mapping.relativePath])
          break
        case "workspace":
          await user.click(screen.getByRole("button", { name: "연결 해제" }))
          expect(api.removeProductLink).toHaveBeenCalledWith(mapping.relativePath)
          break
      }

      // Then
      expectReady()
      expect(api.checkSourceConnection).toHaveBeenCalledTimes(2)
    },
  )

  test.each([
    ["validation", "button"],
    ["validation", "Escape"],
    ["editing", "button"],
    ["editing", "Escape"],
  ] as const)("does not restart checks on %s mapping cancel via %s", async (mode, cancel) => {
    // Given
    const { api, checks } = createFixture()
    const user = await mount(api)
    await settle(checks)
    if (mode === "editing") {
      await user.click(screen.getByRole("button", { name: "설정" }))
      await user.click(screen.getByRole("button", { name: "연결 변경" }))
    } else {
      await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    }
    const dialog = screen.getByRole("dialog", { name: "이 라벨은 어떤 상품인가요?" })

    // When
    if (cancel === "button") {
      await user.click(
        within(dialog).getByRole("button", {
          name: mode === "validation" ? "작업 멈추기" : "취소",
        }),
      )
    } else {
      await user.click(within(dialog).getByRole("radio", { name: /수입 소고기 · 스지 · 미국산/u }))
      await user.keyboard("{Escape}")
    }

    // Then
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    if (mode === "validation") {
      expect(screen.getByRole("button", { name: "라벨 검증 및 수정" })).toBeEnabled()
      await user.click(screen.getByRole("button", { name: "설정" }))
    }
    expectReady()
    expect(api.checkSourceConnection).toHaveBeenCalledTimes(2)
    expect(api.getSnapshot).toHaveBeenCalledOnce()
    expect(api.saveProductLink).not.toHaveBeenCalled()
    expect(api.runValidation).toHaveBeenCalledTimes(mode === "validation" ? 1 : 0)
  })

  test("keeps mapping cancel disabled during save and resumes validation once", async () => {
    // Given
    const { api, checks } = createFixture()
    const saved = Promise.withResolvers<DesktopSnapshot>()
    const resumed = Promise.withResolvers<DesktopValidationResult>()
    api.saveProductLink.mockReturnValue(saved.promise)
    api.runValidation.mockResolvedValueOnce({ kind: "mapping_required", mappings: [mapping] })
    api.runValidation.mockReturnValueOnce(resumed.promise)
    const user = await mount(api)
    await settle(checks)
    await user.click(screen.getByRole("button", { name: "라벨 검증 및 수정" }))
    await user.click(screen.getByRole("radio", { name: /수입 소고기 · 스지 · 미국산/u }))
    await user.click(screen.getByRole("button", { name: "연결하고 계속" }))

    // When: attempt both cancellation paths while persistence is pending.
    const dialog = screen.getByRole("dialog")
    const cancel = within(dialog).getByRole("button", { name: "작업 멈추기" })
    expect(cancel).toBeDisabled()
    dialog.focus()
    await user.keyboard("{Escape}")
    await user.click(cancel)

    // Then: save and rerun remain intact, including readiness after both snapshots.
    expect(dialog).toBeInTheDocument()
    expect(api.runValidation).toHaveBeenCalledOnce()
    await act(async () => {
      saved.resolve(snapshot)
      await saved.promise
    })
    expect(api.runValidation).toHaveBeenCalledTimes(2)
    expect(within(dialog).getByRole("button", { name: "작업 멈추기" })).toBeDisabled()
    await act(async () => {
      resumed.resolve(completed)
      await resumed.promise
    })
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "설정" }))
    expectReady()
    expect(api.checkSourceConnection).toHaveBeenCalledTimes(2)
  })

  test("refreshes changed credentials and ignores older provider responses", async () => {
    // Given: startup checks remain pending.
    const { api, checks } = createFixture()
    const next = createChecks()
    const user = await mount(api)
    api.checkSourceConnection.mockImplementation(next.check)
    await user.click(screen.getByRole("button", { name: "설정" }))
    await user.clear(screen.getByLabelText("MeatWatch 시스템 ID"))
    await user.type(screen.getByLabelText("MeatWatch 시스템 ID"), "newfixture")
    await user.clear(screen.getByLabelText("Mtrace OpenAPI 인증키"))
    await user.type(screen.getByLabelText("Mtrace OpenAPI 인증키"), "new-fixture-key")

    // When
    await user.click(screen.getByRole("button", { name: "설정 저장" }))
    await settle(next)
    await act(async () => {
      checks.meatwatch.resolve({
        kind: "unavailable",
        reason: "timeout",
        source: "meatwatch_import",
      })
      checks.mtrace.reject(new Error("old fixture request"))
      await Promise.allSettled([checks.meatwatch.promise, checks.mtrace.promise])
    })

    // Then
    expectReady()
    expect(api.checkSourceConnection).toHaveBeenCalledTimes(4)
    expect(api.checkSourceConnection).toHaveBeenCalledWith({
      source: "meatwatch_import",
      systemId: "newfixture",
    })
    expect(api.checkSourceConnection).toHaveBeenCalledWith({
      serviceKey: "new-fixture-key",
      source: "mtrace_domestic",
    })
  })

  test("honors manual refresh while only the older domestic check is pending", async () => {
    // Given: MeatWatch settled, so the existing refresh control is available.
    const { api, checks } = createFixture()
    const next = createChecks()
    const user = await mount(api)
    await user.click(screen.getByRole("button", { name: "설정" }))
    await act(async () => {
      checks.meatwatch.resolve({ kind: "ready", source: "meatwatch_import" })
      await checks.meatwatch.promise
    })
    api.checkSourceConnection.mockImplementation(next.check)

    // When
    await user.click(screen.getByRole("button", { name: "이력 조회 연결 확인" }))
    await settle(next)
    await act(async () => {
      checks.mtrace.resolve({
        kind: "unavailable",
        reason: "timeout",
        source: "mtrace_domestic",
      })
      await checks.mtrace.promise
    })

    // Then
    expect(api.checkSourceConnection).toHaveBeenCalledTimes(4)
    expectReady()
  })
})
