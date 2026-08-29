import { fireEvent, render, screen } from "@testing-library/react"
import "@testing-library/jest-dom/vitest"
import { describe, expect, test } from "vitest"
import { PrimitiveShowcase } from "../src/showcase/PrimitiveShowcase.tsx"

describe("PrimitiveShowcase", () => {
  test("documents action and operational feedback states", () => {
    render(<PrimitiveShowcase />)

    expect(screen.getByRole("heading", { level: 1, name: "프리미티브 쇼케이스" })).toBeVisible()
    const idleActions = screen.getAllByRole("button", { name: "라벨 검증 및 수정" })
    expect(idleActions).toHaveLength(2)
    expect(idleActions[0]).toBeEnabled()
    expect(idleActions[1]).toBeDisabled()
    expect(screen.getByRole("button", { name: "검증 중입니다" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }))
    expect(screen.getByText("검증 다시 시도 요청을 확인했습니다.")).toBeVisible()
    expect(screen.getByText("MeatWatch API를 연결하면 이 버튼을 사용할 수 있습니다.")).toBeVisible()

    expect(screen.getByRole("button", { name: "설정" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "전체 라벨 수정" }))
    expect(screen.getByText("현재 검증 화면이 선택되어 있습니다.")).toBeVisible()
    expect(
      [...document.querySelectorAll(".connection-banner")].map((banner) => ({
        mode: banner.getAttribute("data-mode"),
        source: banner.getAttribute("data-source"),
      })),
    ).toEqual([
      { mode: "unconfigured", source: "meatwatch_import" },
      { mode: "approval_pending", source: "meatwatch_import" },
      { mode: "contract_unverified", source: "meatwatch_import" },
      { mode: "unchecked", source: "mtrace_domestic" },
      { mode: "checking", source: "mtrace_domestic" },
      { mode: "connected", source: "mtrace_domestic" },
    ])

    expect(screen.getAllByText("바꿔야 할 이력번호")).toHaveLength(3)
    expect(screen.getByText("등록된 경고가 없습니다")).toBeVisible()
    expect(screen.getByText("이력번호를 확인하고 있습니다")).toBeVisible()
  })

  test("documents file and progress states", () => {
    render(<PrimitiveShowcase />)
    expect(screen.getByText("아직 선택하지 않았습니다")).toBeVisible()
    expect(screen.getByText("저장되지 않은 변경 사항입니다.")).toBeVisible()
    expect(screen.getByText("경로를 읽을 수 없습니다. 다시 선택하세요.")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "라벨 폴더 선택" }))
    expect(screen.getByText("라벨 폴더 선택 요청을 확인했습니다.")).toBeVisible()
    const outputFieldButton = screen.getByRole("button", { name: "출력 폴더 다시 선택" })
    expect(outputFieldButton).toBeDefined()
    outputFieldButton?.focus()
    expect(outputFieldButton).toHaveFocus()

    expect(screen.getByText("원본 LAFX 파일은 읽기만 합니다.")).toBeVisible()
    expect(screen.getByText("경고 이력번호 1개를 확인하세요.")).toBeVisible()
    expect(screen.getByText("XLSX 열 이름을 찾지 못했습니다.")).toBeVisible()
    expect(screen.getByText("검증된 라벨 데이터가 준비되었습니다.")).toBeVisible()
    expect(screen.getByRole("list", { name: "검증 진행 상태" })).toBeVisible()
    expect(screen.getByRole("radio", { name: /전체 라벨 수정/ })).toBeChecked()
    expect(screen.getByRole("heading", { name: "이번 작업 파일 내역" })).toBeVisible()
    expect(screen.getAllByText("돼지고기/수입삼겹살500g(구이용).lafx")).toHaveLength(1)
  })

  test("documents dialog and toast interactions", () => {
    render(<PrimitiveShowcase />)
    const firstNoticeRow = screen
      .getByText(
        (_, element) =>
          element?.tagName === "STRONG" &&
          element.textContent === "한우 등심 (1+등급)(L0287-240508-0012), 최대 소비기한 2일 지남",
      )
      .closest(".notice-row")
    expect(firstNoticeRow).not.toBeNull()
    expect(firstNoticeRow?.closest("details")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "확인 대화상자 열기" }))
    const confirmDialog = screen.getByRole("dialog", { name: "검증을 시작할까요?" })
    expect(confirmDialog).toBeVisible()
    fireEvent(confirmDialog, new Event("cancel"))
    expect(confirmDialog).not.toHaveAttribute("open")

    fireEvent.click(screen.getByRole("button", { name: "금지 경고 열기" }))
    expect(screen.getByRole("dialog", { name: "이 이력번호는 사용할 수 없습니다" })).toBeVisible()
    expect(
      screen.getByText("소비기한을 넘긴 라벨은 생성하지 않습니다. 이력번호를 교체하세요."),
    ).toBeVisible()

    expect(screen.getByText("설정을 저장했습니다.")).toBeVisible()
    expect(screen.getByText("출력 파일을 만들지 못했습니다.")).toBeVisible()
    const toastDismissButtons = screen.getAllByRole("button", { name: "알림 닫기" })
    expect(toastDismissButtons).toHaveLength(2)
    const firstToastDismissButton = toastDismissButtons.at(0)
    if (firstToastDismissButton === undefined) {
      throw new Error("Expected a toast dismiss button")
    }
    fireEvent.click(firstToastDismissButton)
    expect(screen.getAllByRole("button", { name: "알림 닫기" })).toHaveLength(1)
    expect(screen.getByText("알림을 닫았습니다")).toBeInTheDocument()
  })
})
