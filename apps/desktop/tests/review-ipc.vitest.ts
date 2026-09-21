import path from "node:path"
import { pathToFileURL } from "node:url"
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest"

const reviewToken = {
  candidateHistories: { current: "912009700435", xlsx: "915047900063" },
  currentContentSha256: "a".repeat(64),
  productMappingKey: "수입 돼지고기|수입삼겹살|독일",
  reason: "novel_external_conflict",
  relativePath: "돼지고기/수입삼겹살500g.lafx",
  workspaceId: "b".repeat(32),
} as const

const harness = vi.hoisted(() => ({
  acceptReviews: vi.fn(),
  gateway: {
    checkConnections: vi.fn(),
    lookupSlaughterPeriod: vi.fn(),
  },
  handlers: new Map<string, (event: unknown, argument: unknown) => unknown>(),
  ledger: { identity: "ledger" },
  mappings: [
    {
      label: { partName: "수입삼겹살", species: "pork" },
      target: { category: "수입 돼지고기", origin: "독일", productName: "수입삼겹살" },
    },
  ],
  readyCallback: undefined as (() => Promise<void>) | undefined,
  runValidation: vi.fn(),
  settings: {
    archiveDirectory: "C:\\KindMeat\\Archive",
    inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
    labelFolder: "C:\\KindMeat\\Labels",
    meatWatchSystemId: "shop2000",
    openAtLogin: false,
    outputDirectory: "C:\\KindMeat\\Output",
  },
}))

vi.mock("electron", () => {
  class BrowserWindow {
    static getAllWindows(): readonly BrowserWindow[] {
      return []
    }

    readonly webContents = {
      on: vi.fn(),
      session: { setPermissionRequestHandler: vi.fn() },
      setWindowOpenHandler: vi.fn(),
    }

    loadFile(): Promise<void> {
      return Promise.resolve()
    }

    loadURL(): Promise<void> {
      return Promise.resolve()
    }

    once(): void {}

    show(): void {}
  }

  return {
    app: {
      getPath: () => "/test/user-data",
      isPackaged: true,
      on: vi.fn(),
      quit: vi.fn(),
      requestSingleInstanceLock: () => true,
      setLoginItemSettings: vi.fn(),
      whenReady: () => ({
        // biome-ignore lint/suspicious/noThenProperty: Electron's whenReady API returns a Promise.
        then: (callback: () => Promise<void>) => {
          harness.readyCallback = callback
          return Promise.resolve()
        },
      }),
    },
    BrowserWindow,
    dialog: { showOpenDialog: vi.fn() },
    ipcMain: {
      handle: (channel: string, listener: (event: unknown, argument: unknown) => unknown) => {
        harness.handlers.set(channel, listener)
      },
    },
  }
})

vi.mock("../electron/app-state-store.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../electron/app-state-store.ts")>()),
  createAppStateStore: () => ({
    read: async () => ({
      completionHistory: [{ result: { outputPath: "/remembered/current" } }],
      mappings: harness.mappings,
      productLinks: [],
      exclusions: [],
      workspaces: [],
      version: 1,
    }),
  }),
}))

vi.mock("../electron/provenance-ledger.ts", () => ({
  createLedgerCloser: () => vi.fn(),
  openProvenanceLedger: async () => ({ kind: "ready", ledger: harness.ledger }),
  provenanceLedgerFileName: "label-provenance.sqlite3",
}))

vi.mock("../electron/workspace-identity.ts", () => ({
  resolveWorkspaceIdentity: async () => ({
    canonicalRoot: harness.settings.labelFolder,
    workspaceId: "a".repeat(32),
  }),
}))

vi.mock("../electron/provenance-validation-desktop.ts", () => ({
  resolveDesktopHistoryReviews: async (
    gate: { running: boolean },
    decisions: readonly { readonly token: { readonly relativePath: string } }[],
    loadInput: () => Promise<unknown>,
  ) => {
    const first = decisions[0]
    if (first === undefined) throw new TypeError("Invalid history review decisions")
    if (gate.running) {
      return {
        acceptedRelativePaths: [],
        failedRelativePath: first.token.relativePath,
        kind: "rejected",
        reason: "validation_in_progress",
      }
    }
    gate.running = true
    try {
      return await harness.acceptReviews(await loadInput(), decisions)
    } finally {
      gate.running = false
    }
  },
}))

vi.mock("../electron/settings-store.ts", () => ({
  emptyDesktopSettings: harness.settings,
  readDesktopSettings: async () => harness.settings,
  writeDesktopSettings: async () => harness.settings,
}))

vi.mock("../electron/validation-adapter.ts", () => ({
  createDesktopHistoryGateway: () => harness.gateway,
  createDesktopValidationDependencies: vi.fn(),
  runDesktopValidation: harness.runValidation,
}))

function trustedEvent(): { readonly senderFrame: { readonly url: string } } {
  const rendererPath = path.resolve(import.meta.dirname, "../dist/index.html")
  return { senderFrame: { url: pathToFileURL(rendererPath).toString() } }
}

describe("history review IPC", () => {
  beforeAll(async () => {
    await import("../electron/main.ts")
    const ready = harness.readyCallback
    if (ready === undefined) throw new Error("Expected Electron ready callback")
    await ready()
  })

  beforeEach(() => {
    harness.acceptReviews.mockReset()
  })

  test("submits_reviews_without_global_completion_roots_or_legacy_mappings", async () => {
    // Given
    const decisions = [
      { choice: "current", token: reviewToken },
      {
        choice: "xlsx",
        token: {
          ...reviewToken,
          currentContentSha256: "c".repeat(64),
          relativePath: "돼지고기/목살500g.lafx",
        },
      },
    ] as const
    harness.acceptReviews.mockResolvedValue({
      acceptedRelativePaths: decisions.map((decision) => decision.token.relativePath),
      kind: "accepted",
    })
    const handler = harness.handlers.get("kindmeat:accept-history-reviews")
    if (handler === undefined) throw new Error("Expected history review IPC handler")

    // When
    const result = await handler(trustedEvent(), decisions)

    // Then
    expect(result).toEqual({
      acceptedRelativePaths: ["돼지고기/수입삼겹살500g.lafx", "돼지고기/목살500g.lafx"],
      kind: "accepted",
    })
    expect(harness.acceptReviews).toHaveBeenCalledWith(
      {
        currentRoot: null,
        historyGateway: harness.gateway,
        ledger: harness.ledger,
        mappingBindings: [],
        settings: harness.settings,
        stagingParentPath: "/test/user-data",
      },
      decisions,
    )
  })

  test("returns_the_source_changed_rejection_from_provenance_acceptance", async () => {
    // Given
    harness.acceptReviews.mockResolvedValue({
      acceptedRelativePaths: [],
      failedRelativePath: reviewToken.relativePath,
      kind: "rejected",
      reason: "source_changed",
    })
    const handler = harness.handlers.get("kindmeat:accept-history-reviews")
    if (handler === undefined) throw new Error("Expected history review IPC handler")

    // When
    const result = await handler(trustedEvent(), [{ choice: "current", token: reviewToken }])

    // Then
    expect(result).toEqual({
      acceptedRelativePaths: [],
      failedRelativePath: reviewToken.relativePath,
      kind: "rejected",
      reason: "source_changed",
    })
  })

  test("blocks_a_second_review_while_the_first_desktop_operation_is_running", async () => {
    // Given
    const started = Promise.withResolvers<void>()
    const acceptance = Promise.withResolvers<{ readonly kind: "accepted" }>()
    harness.acceptReviews.mockImplementation(async () => {
      started.resolve()
      return await acceptance.promise
    })
    const handler = harness.handlers.get("kindmeat:accept-history-reviews")
    if (handler === undefined) throw new Error("Expected history review IPC handler")

    // When
    const decisions = [{ choice: "current", token: reviewToken }] as const
    const first = Promise.resolve(handler(trustedEvent(), decisions))
    await started.promise
    const second = await handler(trustedEvent(), decisions)
    const validation = harness.handlers.get("kindmeat:run-validation")
    if (validation === undefined) throw new Error("Expected validation IPC handler")
    const validationResult = await validation(trustedEvent(), {
      excludedLabelPaths: [],
      listedLabelFolder: "/test/labels",
      listedLabelPaths: [],
      mode: "bulk",
    })
    acceptance.resolve({ kind: "accepted" })

    // Then
    expect(second).toEqual({
      acceptedRelativePaths: [],
      failedRelativePath: reviewToken.relativePath,
      kind: "rejected",
      reason: "validation_in_progress",
    })
    expect(validationResult).toMatchObject({
      kind: "blocked",
      reason: "validation_in_progress",
    })
    await expect(first).resolves.toEqual({ kind: "accepted" })
    expect(harness.acceptReviews).toHaveBeenCalledTimes(1)
    expect(harness.runValidation).not.toHaveBeenCalled()
  })
})
