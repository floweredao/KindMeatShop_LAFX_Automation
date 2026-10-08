// @vitest-environment node

import { mkdtemp, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, vi } from "vitest"

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>()
  return {
    ...actual,
    // Electron 43 (Node 24) on Windows reports the first created directory as `\\?\C:\...`.
    mkdir: async (...args: Parameters<typeof actual.mkdir>) => {
      const created = await actual.mkdir(...args)
      return created === undefined ? undefined : `\\\\?\\${created}`
    },
  }
})

const { createManagedDirectory } = await import("../electron/managed-label-backup-capture.ts")

test("creates nested managed directories when mkdir reports a namespaced first path", {
  timeout: 5_000,
}, async () => {
  // Given
  const root = await mkdtemp(join(tmpdir(), "kindmeat-managed-directory-"))
  const target = join(root, "label-data", "workspace", "staging")
  try {
    // When
    await createManagedDirectory(target)
    // Then
    expect((await stat(target)).isDirectory()).toBe(true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
