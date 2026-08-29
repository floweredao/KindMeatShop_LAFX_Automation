import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { FuseV1Options } from "@electron/fuses"
import { describe, expect, test } from "vitest"
import { packagedFuseConfiguration } from "../../../scripts/harden-electron-fuses.mjs"
import * as ipcContractModule from "../electron/ipc-contract.ts"
import { parseDesktopValidationRequest, parseMeatWatchSystemId } from "../electron/ipc-contract.ts"
import {
  isAllowedRendererNavigation,
  isDevelopmentQaBridgeFileSafe,
  resolveDevelopmentQaBridgePath,
  resolveDevelopmentRendererUrl,
} from "../electron/security-policy.ts"
import { settingsPathsAreApproved } from "../electron/settings-path-approval.ts"
import {
  emptyDesktopSettings,
  readDesktopSettings,
  writeDesktopSettings,
} from "../electron/settings-store.ts"
import { applyWindowsStartupRegistration } from "../electron/startup-registration.ts"
import { resolveRendererRoute } from "../src/routing.ts"
import { desktopConnectSource } from "../vite.config.ts"

describe("Electron security boundaries", () => {
  test("source_readiness_IPC_parses_meatwatch_and_mtrace_independently", () => {
    const candidate = Reflect.get(ipcContractModule, "parseSourceConnectionRequest")
    expect(typeof candidate).toBe("function")
    if (typeof candidate !== "function") return

    expect(candidate({ source: "meatwatch_import", systemId: " shop2000 " })).toEqual({
      source: "meatwatch_import",
      systemId: "shop2000",
    })
    expect(candidate({ serviceKey: " issued-key ", source: "mtrace_domestic" })).toEqual({
      serviceKey: "issued-key",
      source: "mtrace_domestic",
    })
    expect(candidate({ source: "mtrace_domestic" })).toBeNull()
    const encodedKey = "%2B".repeat(40)
    expect(candidate({ serviceKey: encodedKey, source: "mtrace_domestic" })).toEqual({
      serviceKey: encodedKey,
      source: "mtrace_domestic",
    })
    expect(candidate({ serviceKey: "k".repeat(301), source: "mtrace_domestic" })).toBeNull()
    expect(candidate({ source: "mtrace_domestic", systemId: "wrong-field" })).toBeNull()
    expect(candidate({ extra: true, source: "meatwatch_import", systemId: "shop2000" })).toBeNull()
  })

  test("persisted_mapping_IPC_accepts_only_identity_and_completion_UUID", () => {
    const parseMapping = Reflect.get(ipcContractModule, "parseProductMappingBinding")
    const parseEntryId = Reflect.get(ipcContractModule, "parseCompletionEntryId")
    expect(typeof parseMapping).toBe("function")
    expect(typeof parseEntryId).toBe("function")
    if (typeof parseMapping !== "function" || typeof parseEntryId !== "function") return

    const binding = {
      label: { partName: "수입 스지", species: "unknown" },
      target: { category: "수입 소고기", origin: "미국산", productName: "스지" },
    }
    expect(parseMapping(binding)).toEqual(binding)
    expect(parseMapping({ ...binding, historyNumber: "must-not-persist" })).toBeNull()
    expect(parseMapping({ ...binding, sourceRow: 20 })).toBeNull()
    expect(parseEntryId("11111111-1111-4111-8111-111111111111")).toBe(
      "11111111-1111-4111-8111-111111111111",
    )
    expect(parseEntryId("../unsafe")).toBeNull()
  })

  test("file renderer keeps the Electron privilege required to load its local bundle", () => {
    expect(packagedFuseConfiguration[FuseV1Options.GrantFileProtocolExtraPrivileges]).toBe(true)
  })

  test("connection IPC accepts only a trimmed system ID within the UI limit", () => {
    expect(parseMeatWatchSystemId(" draft2000 ")).toBe("draft2000")
    expect(parseMeatWatchSystemId("")).toBe("")
    expect(parseMeatWatchSystemId("123456789012")).toBeNull()
    expect(parseMeatWatchSystemId({ meatWatchSystemId: "draft2000" })).toBeNull()
  })

  test("validation IPC accepts only exact bulk or non-empty individual requests", () => {
    expect(
      parseDesktopValidationRequest({
        excludedLabelPaths: ["냉장/등심.lafx"],
        listedLabelFolder: "C:\\KindMeat\\Labels",
        listedLabelPaths: ["냉장/등심.lafx", "냉장/안심.lafx"],
        mode: "bulk",
      }),
    ).toEqual({
      excludedLabelPaths: ["냉장/등심.lafx"],
      listedLabelFolder: "C:\\KindMeat\\Labels",
      listedLabelPaths: ["냉장/등심.lafx", "냉장/안심.lafx"],
      mode: "bulk",
    })
    expect(
      parseDesktopValidationRequest({
        labelPath: " C:\\Labels\\냉장\\등심.lafx ",
        mode: "individual",
      }),
    ).toEqual({ labelPath: "C:\\Labels\\냉장\\등심.lafx", mode: "individual" })
    expect(parseDesktopValidationRequest({ labelPath: "", mode: "individual" })).toBeNull()
    expect(
      parseDesktopValidationRequest({ labelPath: "labels/냉장/등심.lafx", mode: "individual" }),
    ).toBeNull()
    expect(
      parseDesktopValidationRequest({
        excludedLabelPaths: [],
        listedLabelFolder: "C:\\KindMeat\\Labels",
        listedLabelPaths: [],
        mode: "bulk",
      }),
    ).toEqual({
      excludedLabelPaths: [],
      listedLabelFolder: "C:\\KindMeat\\Labels",
      listedLabelPaths: [],
      mode: "bulk",
    })
    expect(
      parseDesktopValidationRequest({
        excludedLabelPaths: ["../outside.lafx"],
        listedLabelFolder: "C:\\KindMeat\\Labels",
        listedLabelPaths: ["../outside.lafx"],
        mode: "bulk",
      }),
    ).toBeNull()
    expect(
      parseDesktopValidationRequest({
        excludedLabelPaths: ["냉장/등심.lafx", "냉장/등심.lafx"],
        listedLabelFolder: "C:\\KindMeat\\Labels",
        listedLabelPaths: ["냉장/등심.lafx"],
        mode: "bulk",
      }),
    ).toBeNull()
    expect(
      parseDesktopValidationRequest({
        excludedLabelPaths: ["냉장/등심.lafx"],
        listedLabelFolder: "C:\\KindMeat\\Labels",
        listedLabelPaths: ["냉장/안심.lafx"],
        mode: "bulk",
      }),
    ).toBeNull()
    expect(parseDesktopValidationRequest({ mode: "bulk" })).toBeNull()
    expect(
      parseDesktopValidationRequest({
        excludedLabelPaths: [],
        listedLabelFolder: "labels",
        listedLabelPaths: [],
        mode: "bulk",
      }),
    ).toBeNull()
    expect(
      parseDesktopValidationRequest({
        excludedLabelPaths: [],
        extra: true,
        listedLabelFolder: "C:\\KindMeat\\Labels",
        listedLabelPaths: [],
        mode: "bulk",
      }),
    ).toBeNull()
    expect(parseDesktopValidationRequest(null)).toBeNull()
  })

  test("validation_IPC_accepts_one_portable_supported_history_correction", () => {
    // Given
    const request = {
      excludedLabelPaths: [],
      historyCorrection: {
        historyNumber: " 915047900063 ",
        relativePath: "돼지고기/항정살500g.lafx",
      },
      listedLabelFolder: "C:\\KindMeat\\Labels",
      listedLabelPaths: ["돼지고기/항정살500g.lafx"],
      mode: "bulk",
    }

    // When
    const parsed = parseDesktopValidationRequest(request)

    // Then
    expect(parsed).toEqual({
      ...request,
      historyCorrection: { ...request.historyCorrection, historyNumber: "915047900063" },
    })
  })

  test("validation_IPC_rejects_malformed_history_corrections", () => {
    // Given
    const request = {
      excludedLabelPaths: [],
      listedLabelFolder: "C:\\KindMeat\\Labels",
      listedLabelPaths: ["돼지고기/항정살500g.lafx"],
      mode: "bulk",
    }

    // When / Then
    expect(
      parseDesktopValidationRequest({
        ...request,
        historyCorrection: { historyNumber: "915047900063", relativePath: "../outside.lafx" },
      }),
    ).toBeNull()
    expect(
      parseDesktopValidationRequest({
        ...request,
        historyCorrection: { historyNumber: "", relativePath: "항정살500g.lafx" },
      }),
    ).toBeNull()
    expect(
      parseDesktopValidationRequest({
        ...request,
        historyCorrection: {
          historyNumber: "915047900063",
          relativePath: "돼지고기/목살500g.lafx",
        },
      }),
    ).toBeNull()
    expect(
      parseDesktopValidationRequest({
        ...request,
        historyCorrection: {
          extra: true,
          historyNumber: "915047900063",
          relativePath: "항정살500g.lafx",
        },
      }),
    ).toBeNull()
  })

  test("history_review_IPC_parses_a_strict_bounded_decision_batch", () => {
    // Given
    const parseReviews = Reflect.get(ipcContractModule, "parseHistoryReviewDecisions")
    const token = {
      candidateHistories: { current: "912009700435", xlsx: "915047900063" },
      currentContentSha256: "a".repeat(64),
      productMappingKey: "수입 돼지고기|수입삼겹살|독일",
      reason: "novel_external_conflict",
      relativePath: "돼지고기/수입삼겹살500g.lafx",
      workspaceId: "b".repeat(32),
    }
    expect(typeof parseReviews).toBe("function")
    if (typeof parseReviews !== "function") return

    // When / Then
    expect(
      parseReviews([
        { choice: "current", token },
        {
          choice: "xlsx",
          token: {
            ...token,
            currentContentSha256: "c".repeat(64),
            relativePath: "돼지고기/목살500g.lafx",
          },
        },
      ]),
    ).toHaveLength(2)
    expect(parseReviews([])).toBeNull()
    expect(
      parseReviews(
        Array.from({ length: 513 }, (_, index) => ({
          choice: "current",
          token: {
            ...token,
            currentContentSha256: index.toString(16).padStart(64, "0"),
          },
        })),
      ),
    ).toBeNull()
    expect(parseReviews([{ choice: "other", token }])).toBeNull()
    expect(parseReviews([{ choice: "current", token: { ...token, extra: true } }])).toBeNull()
    expect(
      parseReviews([
        { choice: "current", token },
        { choice: "xlsx", token: { ...token, productMappingKey: "different" } },
      ]),
    ).toBeNull()
    expect(
      parseReviews([{ choice: "current", token: { ...token, currentContentSha256: "malformed" } }]),
    ).toBeNull()
    expect(
      parseReviews([{ choice: "current", token: { ...token, relativePath: "../outside.lafx" } }]),
    ).toBeNull()
    expect(
      parseReviews([
        {
          choice: "current",
          token: { ...token, candidateHistories: { current: "", xlsx: null } },
        },
      ]),
    ).toBeNull()
  })

  test("trusted_IPC_handler_rejects_an_untrusted_renderer_before_dispatch", async () => {
    // Given
    const createHandler = Reflect.get(ipcContractModule, "createTrustedIpcHandler")
    expect(typeof createHandler).toBe("function")
    if (typeof createHandler !== "function") return
    let registered: Parameters<Electron.IpcMain["handle"]>[1] | undefined
    const handle = createHandler(
      {
        handle: (_channel: string, listener: Parameters<Electron.IpcMain["handle"]>[1]) => {
          registered = listener
        },
      },
      "file:///opt/kindmeat/index.html",
      null,
    )
    const dispatched: unknown[] = []
    handle("kindmeat:accept-history-reviews", (argument: unknown) => {
      dispatched.push(argument)
      return { kind: "accepted" }
    })
    const listener = registered
    if (listener === undefined) throw new Error("Expected an IPC listener")

    // When
    const invocation = Promise.resolve().then(() =>
      Reflect.apply(listener, null, [
        { senderFrame: { url: "https://attacker.example/" } },
        { forged: true },
      ]),
    )

    // Then
    await expect(invocation).rejects.toThrow("untrusted renderer")
    expect(dispatched).toEqual([])
  })

  test("validation IPC rejects oversized path strings and label collections", () => {
    const excessivePaths = Array.from(
      { length: 513 },
      (_, index) => `돼지고기/부위${index}500g.lafx`,
    )
    expect(
      parseDesktopValidationRequest({
        excludedLabelPaths: [],
        listedLabelFolder: "C".repeat(4097),
        listedLabelPaths: [],
        mode: "bulk",
      }),
    ).toBeNull()
    expect(
      parseDesktopValidationRequest({
        excludedLabelPaths: [],
        listedLabelFolder: "C:\\KindMeat\\Labels",
        listedLabelPaths: excessivePaths,
        mode: "bulk",
      }),
    ).toBeNull()
    expect(
      parseDesktopValidationRequest({
        labelPath: `C:\\${"a".repeat(4097)}.lafx`,
        mode: "individual",
      }),
    ).toBeNull()
  })

  test("packaged builds and remote development URLs always use the local renderer", () => {
    expect(resolveDevelopmentRendererUrl("https://attacker.example/app", true)).toBeNull()
    expect(resolveDevelopmentRendererUrl("http://127.0.0.1:5173", true)).toBeNull()
    expect(resolveDevelopmentRendererUrl("https://127.0.0.1:5173", false)).toBeNull()
    expect(resolveDevelopmentRendererUrl("http://user@localhost:5173", false)).toBeNull()
    expect(resolveDevelopmentRendererUrl("not a url", false)).toBeNull()
  })

  test("production CSP denies renderer connections while development stays local-only", () => {
    expect(desktopConnectSource(false)).toBe("'none'")
    expect(desktopConnectSource(true)).toBe(
      "'self' http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:*",
    )
  })

  test("settings reject path changes that did not come from a main-process dialog", () => {
    const current = {
      ...emptyDesktopSettings,
      labelFolder: "C:\\KindMeat\\Labels",
    }
    const unchanged = {
      ...current,
      meatWatchSystemId: "draft2000",
    }
    const selected = {
      ...unchanged,
      outputDirectory: "C:\\KindMeat\\Output",
    }
    const forged = {
      ...selected,
      archiveDirectory: "C:\\Windows\\System32",
    }

    expect(settingsPathsAreApproved(current, unchanged, new Map())).toBe(true)
    expect(
      settingsPathsAreApproved(
        current,
        selected,
        new Map([["outputDirectory", "C:\\KindMeat\\Output"]]),
      ),
    ).toBe(true)
    expect(
      settingsPathsAreApproved(
        current,
        forged,
        new Map([["outputDirectory", "C:\\KindMeat\\Output"]]),
      ),
    ).toBe(false)
    expect(
      settingsPathsAreApproved(
        current,
        selected,
        new Map([["archiveDirectory", "C:\\KindMeat\\Output"]]),
      ),
    ).toBe(false)
  })

  test("unpackaged development accepts only credential-free loopback HTTP", () => {
    expect(resolveDevelopmentRendererUrl("http://127.0.0.1:5173", false)).toBe(
      "http://127.0.0.1:5173/",
    )
    expect(resolveDevelopmentRendererUrl("http://localhost:4173/app", false)).toBe(
      "http://localhost:4173/app",
    )
  })

  test("development QA bridge is restricted to an unpackaged .omo/qa module", () => {
    const projectRoot = path.resolve("/workspace/kindmeat")
    const approvedBridge = path.join(projectRoot, ".omo", "qa", "happy-path-bridge.mjs")

    expect(resolveDevelopmentQaBridgePath(approvedBridge, false, projectRoot)).toBe(approvedBridge)
    expect(resolveDevelopmentQaBridgePath(approvedBridge, true, projectRoot)).toBeNull()
    expect(
      resolveDevelopmentQaBridgePath(".omo/qa/happy-path-bridge.mjs", false, projectRoot),
    ).toBeNull()
    expect(
      resolveDevelopmentQaBridgePath(
        path.join(projectRoot, "apps", "desktop", "bridge.mjs"),
        false,
        projectRoot,
      ),
    ).toBeNull()
    expect(
      resolveDevelopmentQaBridgePath(
        path.join(projectRoot, ".omo", "qa", "bridge.js"),
        false,
        projectRoot,
      ),
    ).toBeNull()
  })

  test("development QA bridge rejects a symlink that escapes .omo/qa", async () => {
    const projectRoot = await mkdtemp(path.join(tmpdir(), "kindmeat-qa-policy-"))
    const qaRoot = path.join(projectRoot, ".omo", "qa")
    const approvedBridge = path.join(qaRoot, "approved.mjs")
    const outsideBridge = path.join(projectRoot, "outside.mjs")
    const linkedBridge = path.join(qaRoot, "linked.mjs")
    try {
      await mkdir(qaRoot, { recursive: true })
      await writeFile(approvedBridge, "export {}", "utf8")
      await writeFile(outsideBridge, "export {}", "utf8")
      await symlink(outsideBridge, linkedBridge)

      await expect(isDevelopmentQaBridgeFileSafe(approvedBridge, projectRoot)).resolves.toBe(true)
      await expect(isDevelopmentQaBridgeFileSafe(linkedBridge, projectRoot)).resolves.toBe(false)

      await rm(qaRoot, { recursive: true })
      const outsideQaRoot = path.join(projectRoot, "outside-qa")
      const parentLinkedBridge = path.join(qaRoot, "parent-linked.mjs")
      await mkdir(outsideQaRoot)
      await writeFile(path.join(outsideQaRoot, "parent-linked.mjs"), "export {}", "utf8")
      await symlink(outsideQaRoot, qaRoot)
      await expect(isDevelopmentQaBridgeFileSafe(parentLinkedBridge, projectRoot)).resolves.toBe(
        false,
      )
    } finally {
      await rm(projectRoot, { force: true, recursive: true })
    }
  })

  test("top-level navigation stays on the local file or approved development origin", () => {
    const localRenderer = "file:///C:/Program%20Files/KindMeat/dist/index.html"
    const developmentRenderer = "http://127.0.0.1:5173/"

    expect(isAllowedRendererNavigation(`${localRenderer}?theme=dark`, localRenderer, null)).toBe(
      true,
    )
    expect(isAllowedRendererNavigation("file:///C:/Temp/attacker.html", localRenderer, null)).toBe(
      false,
    )
    expect(
      isAllowedRendererNavigation(
        "file://attacker/C:/Program%20Files/KindMeat/dist/index.html",
        localRenderer,
        null,
      ),
    ).toBe(false)
    expect(
      isAllowedRendererNavigation(
        "http://127.0.0.1:5173/settings",
        localRenderer,
        developmentRenderer,
      ),
    ).toBe(true)
    expect(
      isAllowedRendererNavigation(
        "https://attacker.example/redirect",
        localRenderer,
        developmentRenderer,
      ),
    ).toBe(false)
    expect(
      isAllowedRendererNavigation(
        "http://user@127.0.0.1:5173/settings",
        localRenderer,
        developmentRenderer,
      ),
    ).toBe(false)
  })

  test("notice fixtures are unavailable when the Electron bridge exists", () => {
    expect(resolveRendererRoute("/", "?scenario=notices", true)).toEqual({
      kind: "product",
      scenario: null,
    })
    expect(resolveRendererRoute("/", "?scenario=notices", false)).toEqual({
      kind: "product",
      scenario: "notices",
    })
  })
})

describe("desktop settings persistence", () => {
  test("missing settings are empty, replacement is readable, and corrupt settings fail closed", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "kindmeat-settings-"))
    const settingsPath = path.join(directory, "settings.json")
    try {
      expect(await readDesktopSettings(settingsPath)).toEqual(emptyDesktopSettings)

      await writeFile(
        settingsPath,
        JSON.stringify({
          inventoryWorkbook: "C:\\KindMeat\\legacy.xlsx",
          labelFolder: "C:\\KindMeat\\Legacy-Labels",
          outputDirectory: "C:\\KindMeat\\Legacy-Output",
        }),
        "utf8",
      )
      expect(await readDesktopSettings(settingsPath)).toEqual({
        archiveDirectory: "",
        inventoryWorkbook: "C:\\KindMeat\\legacy.xlsx",
        labelFolder: "C:\\KindMeat\\Legacy-Labels",
        meatWatchSystemId: "",
        mtraceServiceKey: "",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Legacy-Output",
      })

      const first = {
        archiveDirectory: "C:\\KindMeat\\Archive-A",
        inventoryWorkbook: "C:\\KindMeat\\inventory-a.xlsx",
        labelFolder: "C:\\KindMeat\\Labels-A",
        meatWatchSystemId: "shop-a",
        mtraceServiceKey: "mtrace-key-a",
        openAtLogin: true,
        outputDirectory: "C:\\KindMeat\\Output-A",
      }
      const second = {
        archiveDirectory: "C:\\KindMeat\\Archive-B",
        inventoryWorkbook: "C:\\KindMeat\\inventory-b.xlsx",
        labelFolder: "C:\\KindMeat\\Labels-B",
        meatWatchSystemId: "shop-b",
        mtraceServiceKey: "mtrace-key-b",
        openAtLogin: false,
        outputDirectory: "C:\\KindMeat\\Output-B",
      }
      await writeDesktopSettings(settingsPath, first)
      const secondWithEncodedKey = { ...second, mtraceServiceKey: "%2B".repeat(40) }
      await writeDesktopSettings(settingsPath, secondWithEncodedKey)
      expect(await readDesktopSettings(settingsPath)).toEqual(secondWithEncodedKey)
      if (process.platform !== "win32") {
        expect((await stat(settingsPath)).mode & 0o777).toBe(0o600)
      }

      await writeFile(
        `${settingsPath}.bak`,
        JSON.stringify({ ...secondWithEncodedKey, mtraceServiceKey: "stale-backup-secret" }),
        "utf8",
      )
      expect(await readDesktopSettings(settingsPath)).toEqual(secondWithEncodedKey)
      await expect(access(`${settingsPath}.bak`)).rejects.toMatchObject({ code: "ENOENT" })

      await rename(settingsPath, `${settingsPath}.bak`)
      expect(await readDesktopSettings(settingsPath)).toEqual(secondWithEncodedKey)
      await expect(access(settingsPath)).resolves.toBeUndefined()
      await expect(access(`${settingsPath}.bak`)).rejects.toMatchObject({ code: "ENOENT" })

      await writeFile(settingsPath, "{not-json", "utf8")
      await expect(readDesktopSettings(settingsPath)).rejects.toBeInstanceOf(SyntaxError)
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  test("concurrent settings saves serialize without losing either transaction", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "kindmeat-settings-concurrent-"))
    const settingsPath = path.join(directory, "settings.json")
    const first = {
      archiveDirectory: "C:\\KindMeat\\Archive-A",
      inventoryWorkbook: "C:\\KindMeat\\inventory-a.xlsx",
      labelFolder: "C:\\KindMeat\\Labels-A",
      meatWatchSystemId: "shop-a",
      mtraceServiceKey: "mtrace-key-a",
      openAtLogin: true,
      outputDirectory: "C:\\KindMeat\\Output-A",
    }
    const second = {
      archiveDirectory: "C:\\KindMeat\\Archive-B",
      inventoryWorkbook: "C:\\KindMeat\\inventory-b.xlsx",
      labelFolder: "C:\\KindMeat\\Labels-B",
      meatWatchSystemId: "shop-b",
      mtraceServiceKey: "mtrace-key-b",
      openAtLogin: false,
      outputDirectory: "C:\\KindMeat\\Output-B",
    }

    try {
      const results = await Promise.allSettled([
        writeDesktopSettings(settingsPath, first),
        writeDesktopSettings(settingsPath, second),
      ])

      expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"])
      const persisted = await readDesktopSettings(settingsPath)
      expect([first, second]).toContainEqual(persisted)
      expect((await readdir(directory)).filter((entry) => entry.endsWith(".tmp"))).toEqual([])
      await expect(access(`${settingsPath}.tmp`)).rejects.toMatchObject({ code: "ENOENT" })
      await expect(access(`${settingsPath}.bak`)).rejects.toMatchObject({ code: "ENOENT" })
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  test("settings persistence rejects oversized renderer path strings", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "kindmeat-settings-budget-"))
    const settingsPath = path.join(directory, "settings.json")
    try {
      await expect(
        writeDesktopSettings(settingsPath, {
          archiveDirectory: "C:\\KindMeat\\Archive",
          inventoryWorkbook: "C:\\KindMeat\\inventory.xlsx",
          labelFolder: "x".repeat(4097),
          meatWatchSystemId: "shop-a",
          openAtLogin: false,
          outputDirectory: "C:\\KindMeat\\Output",
        }),
      ).rejects.toThrow()
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })

  test("settings reject oversized reads and atomically replace corrupt content", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "kindmeat-settings-repair-"))
    const settingsPath = path.join(directory, "settings.json")
    try {
      await writeFile(settingsPath, Buffer.alloc(64 * 1024 + 1))
      await expect(readDesktopSettings(settingsPath)).rejects.toThrow()
      await writeFile(settingsPath, "{not-json")
      await expect(writeDesktopSettings(settingsPath, emptyDesktopSettings)).resolves.toEqual(
        emptyDesktopSettings,
      )
      await expect(readDesktopSettings(settingsPath)).resolves.toEqual(emptyDesktopSettings)
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  })
})

describe("Windows startup registration", () => {
  test("applies_the_saved_open_at_login_choice_only_on_windows", () => {
    const calls: boolean[] = []
    const setLoginItemSettings = ({ openAtLogin }: { readonly openAtLogin: boolean }) => {
      calls.push(openAtLogin)
    }

    applyWindowsStartupRegistration("win32", true, setLoginItemSettings)
    applyWindowsStartupRegistration("darwin", false, setLoginItemSettings)

    expect(calls).toEqual([true])
  })
})
