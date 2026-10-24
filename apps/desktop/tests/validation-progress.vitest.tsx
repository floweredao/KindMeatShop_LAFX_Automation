import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, test, vi } from "vitest"
import type {
  DesktopSnapshot,
  DesktopValidationProgress,
  DesktopValidationResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { ProductApp } from "../src/ProductApp.tsx"

const snapshot: DesktopSnapshot = {
  connection: { kind: "connected" },
  settings: {
    archiveDirectory: "",
    inventoryWorkbook: "C:\\Fixture\\inventory.xlsx",
    labelFolder: "C:\\Fixture\\Labels",
    meatWatchSystemId: "fixture",
    mtraceServiceKey: "fixture-key",
    openAtLogin: false,
    outputDirectory: "",
  },
}

function createApi() {
  const listeners = new Set<(progress: DesktopValidationProgress) => void>()
  const pending: PromiseWithResolvers<DesktopValidationResult>[] = []
  const api = {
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
      labelFolder: snapshot.settings.labelFolder,
      relativePaths: ["a.lafx", "b.lafx", "c.lafx", "d.lafx"],
    })),
    onValidationProgress: (listener: (progress: DesktopValidationProgress) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    openSplitLabelFolders: vi.fn(async () => ({ kind: "opened" as const })),
    runValidation: vi.fn<KindMeatDesktopApi["runValidation"]>(() => {
      const next = Promise.withResolvers<DesktopValidationResult>()
      pending.push(next)
      return next.promise
    }),
    saveSettings: vi.fn<KindMeatDesktopApi["saveSettings"]>(async (settings) => ({
      ...snapshot,
      settings,
    })),
  } satisfies KindMeatDesktopApi
  return {
    api,
    emit: (progress: DesktopValidationProgress) =>
      act(() => {
        for (const listener of listeners) listener(progress)
      }),
    listenerCount: () => listeners.size,
    settle: (result: DesktopValidationResult) =>
      act(async () => {
        const next = pending.shift()
        if (next === undefined) throw new Error("No validation is running")
        next.resolve(result)
        await next.promise
      }),
  }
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

test("the running validation shows stage, percent and remaining labels from main progress", async () => {
  // Given
  const fixture = createApi()
  const user = await mount(fixture.api)
  // When
  await user.click(await screen.findByRole("button", { name: "라벨 검증 및 수정" }))
  fixture.emit({ completed: 1, stage: "checking", total: 4 })
  // Then
  const bar = await screen.findByRole("progressbar", { name: /이력번호 조회와 라벨 검증/u })
  expect(bar).toHaveAttribute("value", "25")
  expect(screen.getByText("라벨 4개 중 1개 확인 · 남은 라벨 3개")).toBeInTheDocument()
  expect(screen.getByText("2/4단계")).toBeInTheDocument()
  // When
  fixture.emit({ completed: 0, stage: "saving", total: 3 })
  // Then
  expect(screen.getByRole("progressbar", { name: /백업 후 라벨에 반영/u })).toHaveAttribute(
    "value",
    "88",
  )
})

test("progress disappears and the subscription ends when a run is blocked", async () => {
  // Given
  const fixture = createApi()
  const user = await mount(fixture.api)
  await user.click(await screen.findByRole("button", { name: "라벨 검증 및 수정" }))
  fixture.emit({ completed: 2, stage: "checking", total: 4 })
  expect(fixture.listenerCount()).toBe(1)
  // When
  await fixture.settle({ kind: "blocked", message: "연결을 확인하세요.", reason: "fixture" })
  // Then
  expect(screen.queryByRole("progressbar")).not.toBeInTheDocument()
  expect(fixture.listenerCount()).toBe(0)
  // When
  await user.click(screen.getByRole("button", { name: "다시 시도" }))
  // Then
  expect(await screen.findByRole("progressbar", { name: /라벨과 관리대장 읽기/u })).toHaveAttribute(
    "value",
    "2",
  )
})
