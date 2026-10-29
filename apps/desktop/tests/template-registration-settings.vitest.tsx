import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, test, vi } from "vitest"
import type { DesktopTemplateCandidateList, KindMeatDesktopApi } from "../electron/contracts.ts"
import { TemplateRegistrationSettings } from "../src/components/TemplateRegistrationSettings.tsx"
import { browserDesktopApi } from "../src/product-scenarios.ts"

const sha = (digit: string) => digit.repeat(64)
const listing: DesktopTemplateCandidateList = {
  kind: "ready",
  candidates: [
    { kind: "new", relativePath: "소고기/신상품500g.lafx", sha256: sha("a") },
    { kind: "changed", relativePath: "소고기/안창살.lafx", sha256: sha("b") },
  ],
  lastRegistration: null,
}

async function fixture() {
  const listTemplateCandidates = vi.fn(async () => listing)
  const registerTemplateLabels = vi.fn<NonNullable<KindMeatDesktopApi["registerTemplateLabels"]>>(
    async (request) => ({
      kind: "registered",
      message: `라벨 ${request.labels.length}개를 기준에 등록했습니다.`,
      relativePaths: request.labels.map((label) => label.relativePath),
    }),
  )
  await act(async () => {
    render(
      <TemplateRegistrationSettings
        api={{ ...browserDesktopApi, listTemplateCandidates, registerTemplateLabels }}
        disabled={false}
        labelFolder="C:\\Store\\Labels"
        onBusyChange={vi.fn()}
      />,
    )
  })
  return { listTemplateCandidates, registerTemplateLabels, user: userEvent.setup() }
}

test("lists each label with its reason and registers nothing when cancelled", async () => {
  // Given
  const { registerTemplateLabels, user } = await fixture()
  const list = screen.getByRole("list", { name: "기준에 등록할 라벨" })
  expect(within(list).getByText("처음 등록한 뒤 새로 넣은 라벨")).toBeVisible()
  expect(
    within(list).getByText("날짜·이력번호 말고 문구·그림이 바뀌었거나 칸을 넣고 뺀 라벨"),
  ).toBeVisible()

  // When
  await user.click(screen.getByRole("button", { name: "선택한 라벨 기준에 등록" }))
  const dialog = screen.getByRole("dialog", { name: "새 기준으로 등록할까요?" })
  await user.click(within(dialog).getByRole("button", { name: "취소" }))

  // Then
  expect(registerTemplateLabels).not.toHaveBeenCalled()
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
})

test("registers only the checked labels after confirmation", async () => {
  // Given
  const { listTemplateCandidates, registerTemplateLabels, user } = await fixture()
  await user.click(screen.getByRole("checkbox", { name: "소고기/안창살.lafx" }))

  // When
  await user.click(screen.getByRole("button", { name: "선택한 라벨 기준에 등록" }))
  const dialog = screen.getByRole("dialog", { name: "새 기준으로 등록할까요?" })
  await user.click(within(dialog).getByRole("button", { name: "등록" }))

  // Then
  expect(registerTemplateLabels).toHaveBeenCalledWith({
    labels: [{ relativePath: "소고기/신상품500g.lafx", sha256: sha("a") }],
  })
  expect(await screen.findByText("라벨 1개를 기준에 등록했습니다.")).toBeVisible()
  expect(listTemplateCandidates).toHaveBeenCalledTimes(2)
})
