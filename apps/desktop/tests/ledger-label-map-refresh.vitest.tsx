import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, test, vi } from "vitest"
import type { DesktopLedgerLabelMap, KindMeatDesktopApi } from "../electron/contracts.ts"
import { LedgerLabelMapDialog } from "../src/components/LedgerLabelMapDialog.tsx"

type Deferred = {
  readonly promise: Promise<DesktopLedgerLabelMap>
  readonly resolve: (map: DesktopLedgerLabelMap) => void
}

function deferred(): Deferred {
  let resolve: (map: DesktopLedgerLabelMap) => void = () => undefined
  const promise = new Promise<DesktopLedgerLabelMap>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function mapWithMissing(missingProductName: string): DesktopLedgerLabelMap {
  return {
    kind: "ready",
    products: [
      {
        identity: { category: "수입 돼지고기", origin: "칠레", productName: "수입 목살" },
        relativePaths: ["돼지고기/수입목살500g(구이용).lafx"],
      },
      {
        identity: {
          category: "수입 돼지고기",
          origin: "포르투갈",
          productName: missingProductName,
        },
        relativePaths: [],
      },
      {
        identity: { category: "수입 소고기", origin: "미국산", productName: "부채살" },
        relativePaths: ["소고기/부채살(미국산).lafx"],
      },
    ],
    unlinkedLabels: [],
  }
}

async function mountWith(responses: readonly Deferred[]) {
  let call = 0
  const getLedgerLabelMap = vi.fn(() => {
    const next = responses[call]
    call += 1
    if (next === undefined) throw new Error(`unexpected getLedgerLabelMap call ${call}`)
    return next.promise
  })
  const api = { getLedgerLabelMap } as unknown as KindMeatDesktopApi
  const user = userEvent.setup()
  const view = render(<LedgerLabelMapDialog api={api} onClose={() => {}} onLink={() => {}} />)
  const dialog = screen.getByRole("dialog", { name: "관리대장 ↔ 라벨 연결" })
  return { dialog, getLedgerLabelMap, user, view }
}

describe("ledger-label map refresh", () => {
  test("refresh_button_reloads_in_place_and_keeps_filters", async () => {
    const first = deferred()
    const second = deferred()
    const { dialog, getLedgerLabelMap, user } = await mountWith([first, second])
    await act(async () => first.resolve(mapWithMissing("항정살")))
    const rows = await within(dialog).findByRole("list", { name: "관리대장 상품과 연결된 라벨" })

    await user.click(within(dialog).getByRole("button", { name: /연결 없음만/u }))
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "품목" }),
      "수입 돼지고기",
    )
    expect(within(rows).getByText("항정살")).toBeVisible()

    await user.click(within(dialog).getByRole("button", { name: "새로고침" }))
    expect(getLedgerLabelMap).toHaveBeenCalledTimes(2)
    expect(within(dialog).getByRole("status")).toHaveTextContent("다시 불러오고 있어요")
    expect(within(dialog).getByRole("button", { name: "새로고침" })).toHaveAttribute(
      "aria-busy",
      "true",
    )
    expect(within(rows).getByText("항정살")).toBeVisible()

    await act(async () => second.resolve(mapWithMissing("갈비살")))
    expect(await within(rows).findByText("갈비살")).toBeVisible()
    expect(within(rows).queryByText("항정살")).toBeNull()
    expect(within(dialog).queryByRole("status")).toBeNull()
    expect(within(dialog).getByRole("button", { name: /연결 없음만/u })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(within(dialog).getByRole("combobox", { name: "품목" })).toHaveValue("수입 돼지고기")
  })

  test("window_focus_reloads_while_open_and_stops_after_close", async () => {
    const first = deferred()
    const second = deferred()
    const { dialog, getLedgerLabelMap, view } = await mountWith([first, second])
    await act(async () => first.resolve(mapWithMissing("항정살")))
    const rows = await within(dialog).findByRole("list", { name: "관리대장 상품과 연결된 라벨" })

    act(() => {
      window.dispatchEvent(new Event("focus"))
    })
    expect(getLedgerLabelMap).toHaveBeenCalledTimes(2)
    await act(async () => second.resolve(mapWithMissing("갈비살")))
    expect(await within(rows).findByText("갈비살")).toBeVisible()

    view.unmount()
    window.dispatchEvent(new Event("focus"))
    expect(getLedgerLabelMap).toHaveBeenCalledTimes(2)
  })

  test("stale_response_from_an_older_reload_is_ignored", async () => {
    const first = deferred()
    const slow = deferred()
    const fast = deferred()
    const { dialog, user } = await mountWith([first, slow, fast])
    await act(async () => first.resolve(mapWithMissing("항정살")))
    const rows = await within(dialog).findByRole("list", { name: "관리대장 상품과 연결된 라벨" })

    await user.click(within(dialog).getByRole("button", { name: "새로고침" }))
    act(() => {
      window.dispatchEvent(new Event("focus"))
    })
    await act(async () => fast.resolve(mapWithMissing("갈비살")))
    expect(await within(rows).findByText("갈비살")).toBeVisible()

    await act(async () => slow.resolve(mapWithMissing("등심")))
    expect(within(rows).queryByText("등심")).toBeNull()
    expect(within(rows).getByText("갈비살")).toBeVisible()
  })
})
