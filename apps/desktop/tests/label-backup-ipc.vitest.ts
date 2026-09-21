import { expect, test } from "vitest"
import { parseDesktopLabelRestoreRequest } from "../electron/label-backup-ipc.ts"

const validRequest = {
  backupId: "backup-11111111-1111-4111-8111-111111111111",
  expectedAuthorityRevision: "active-store:revision-3",
  scope: { kind: "label", relativePath: "소고기/등심.lafx" },
}

test("parses a scoped label restore without accepting a filesystem root", () => {
  // Given / When
  const result = parseDesktopLabelRestoreRequest(validRequest)
  // Then
  expect(result).toEqual(validRequest)
})

test("parses an explicitly selected whole-folder restore", () => {
  // Given
  const request = { ...validRequest, scope: { kind: "folder" } }
  // When / Then
  expect(parseDesktopLabelRestoreRequest(request)).toEqual(request)
})

test.each([
  { ...validRequest, backupId: "../backup" },
  { ...validRequest, backupId: "" },
  { ...validRequest, expectedAuthorityRevision: "" },
  { ...validRequest, activeRoot: "C:\\OtherStore" },
  { ...validRequest, scope: { kind: "folder", relativePath: "소고기/등심.lafx" } },
  { ...validRequest, scope: { kind: "label", relativePath: "../등심.lafx" } },
  { ...validRequest, scope: { kind: "label", relativePath: "/등심.lafx" } },
  { ...validRequest, scope: { kind: "label", relativePath: "C:\\등심.lafx" } },
  { ...validRequest, scope: { kind: "label", relativePath: "settings.json" } },
  { ...validRequest, scope: { kind: "label", relativePath: "소고기//등심.lafx" } },
])("rejects an invalid or over-scoped backup restore: %j", (request) => {
  // Given / When / Then
  expect(parseDesktopLabelRestoreRequest(request)).toBeNull()
})
