import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, test, vi } from "vitest"
import type {
  DesktopLabelBackupList,
  DesktopLabelRestoreResult,
  KindMeatDesktopApi,
} from "../electron/contracts.ts"
import { LabelBackupSettings } from "../src/components/LabelBackupSettings.tsx"
import { browserDesktopApi } from "../src/product-scenarios.ts"

const listing: DesktopLabelBackupList = {
  kind: "ready",
  authorityRevision: "active-store:revision-3",
  backups: [
    {
      backupId: "11111111-1111-4111-8111-111111111111",
      createdAt: "2026-09-21T01:00:00.000Z",
      reason: "validation",
      relativePaths: ["소고기/등심.lafx", "돼지고기/목살.lafx"],
    },
  ],
}

async function fixture() {
  const listLabelBackups = vi.fn(async () => listing)
  const restoreLabelBackup = vi.fn<NonNullable<KindMeatDesktopApi["restoreLabelBackup"]>>(
    async () => ({
      kind: "restored",
      message: "복원 완료",
      restoredRelativePaths: ["소고기/등심.lafx"],
    }),
  )
  const onBusyChange = vi.fn()
  const onRestored = vi.fn(async () => {})
  await act(async () => {
    render(
      <LabelBackupSettings
        api={{ ...browserDesktopApi, listLabelBackups, restoreLabelBackup }}
        disabled={false}
        labelFolder="C:\\Store\\Labels"
        onBusyChange={onBusyChange}
        onRestored={onRestored}
      />,
    )
  })
  return {
    listLabelBackups,
    onBusyChange,
    onRestored,
    restoreLabelBackup,
    user: userEvent.setup(),
  }
}

test("requires confirmation and leaves files untouched when restore is cancelled", async () => {
  // Given
  const { restoreLabelBackup, user } = await fixture()

  // When
  await user.click(screen.getByRole("button", { name: "복원 선택" }))
  const dialog = screen.getByRole("dialog", { name: "라벨 백업 복원" })
  await user.click(within(dialog).getByRole("button", { name: "취소" }))

  // Then
  expect(restoreLabelBackup).not.toHaveBeenCalled()
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "복원 선택" })).toHaveFocus()
})

test("restores only the selected label with the listing revision", async () => {
  // Given
  const { onBusyChange, onRestored, restoreLabelBackup, user } = await fixture()
  await user.click(screen.getByRole("button", { name: "복원 선택" }))
  const dialog = screen.getByRole("dialog", { name: "라벨 백업 복원" })
  await user.selectOptions(
    within(dialog).getByRole("combobox", { name: "복원 범위" }),
    "소고기/등심.lafx",
  )

  // When
  await user.click(within(dialog).getByRole("button", { name: "복원" }))

  // Then
  expect(restoreLabelBackup).toHaveBeenCalledWith({
    backupId: "11111111-1111-4111-8111-111111111111",
    expectedAuthorityRevision: "active-store:revision-3",
    scope: { kind: "label", relativePath: "소고기/등심.lafx" },
  })
  expect(onRestored).toHaveBeenCalledOnce()
  expect(onBusyChange.mock.calls).toEqual([[true], [false]])
})

test("keeps confirmation open and blocks dismissal while restore is pending", async () => {
  // Given
  const { onRestored, restoreLabelBackup, user } = await fixture()
  const pending = Promise.withResolvers<DesktopLabelRestoreResult>()
  restoreLabelBackup.mockReturnValue(pending.promise)
  await user.click(screen.getByRole("button", { name: "복원 선택" }))
  const dialog = screen.getByRole("dialog", { name: "라벨 백업 복원" })
  await user.click(within(dialog).getByRole("button", { name: "복원" }))

  // When
  dialog.focus()
  await user.keyboard("{Escape}")

  // Then
  expect(dialog).toBeInTheDocument()
  expect(within(dialog).getByRole("button", { name: "취소" })).toBeDisabled()
  expect(onRestored).not.toHaveBeenCalled()
  await act(async () => {
    pending.resolve({ kind: "blocked", reason: "stale_backup", message: "백업 목록을 확인하세요." })
    await pending.promise
  })
  expect(onRestored).not.toHaveBeenCalled()
  expect(restoreLabelBackup).toHaveBeenCalledOnce()
})

test("does not announce restore success when the backend rejects it", async () => {
  // Given
  const { onRestored, restoreLabelBackup, user } = await fixture()
  restoreLabelBackup.mockResolvedValue({
    kind: "blocked",
    reason: "source_changed",
    message: "파일이 변경되었습니다.",
  })
  await user.click(screen.getByRole("button", { name: "복원 선택" }))

  // When
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "복원" }))

  // Then
  expect(onRestored).not.toHaveBeenCalled()
  expect(screen.getByRole("alert")).toBeVisible()
})

test("refreshes restore authority when the employee opens confirmation after a settings change", async () => {
  // Given
  const { listLabelBackups, restoreLabelBackup, user } = await fixture()
  listLabelBackups.mockResolvedValue({
    ...listing,
    authorityRevision: "active-store:revision-4",
  })

  // When
  await user.click(screen.getByRole("button", { name: "복원 선택" }))
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "복원" }))

  // Then
  expect(restoreLabelBackup).toHaveBeenCalledWith(
    expect.objectContaining({ expectedAuthorityRevision: "active-store:revision-4" }),
  )
})
