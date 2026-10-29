// @vitest-environment node
import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { afterEach, describe, expect, test } from "vitest"
import { createRoutedHistoryGateway } from "../../../src/history-provider-routing.ts"
import { createMtraceOpenApiGateway } from "../../../src/mtrace-gateway.ts"
import { makeEditableLafxTestFixture } from "../../../tests/lafx-test-fixture.ts"
import { histories, labelPath, latestFixture, secondaryPath } from "./latest-history-support.ts"

// Real SQLite FULL-synchronous publication and verified backups share the host disk.
describe("latest slaughter history", { timeout: 60_000 }, () => {
  let fixture: Awaited<ReturnType<typeof latestFixture>> | undefined
  afterEach(async () => {
    await fixture?.cleanup()
    fixture = undefined
  })

  test("newer_current_beats_older_xlsx_and_is_persisted_only_after_publication", async () => {
    // Given
    const f = await latestFixture()
    fixture = f
    await f.current(histories.current)
    const sourceHashes = await f.fixture.sourceHashes()
    // When
    const prepared = await f.prepare()
    // Then
    expect(prepared.kind).toBe("ready")
    if (prepared.kind !== "ready") return
    expect(prepared.effectiveHistories.get(labelPath)).toMatchObject({
      historyNumber: histories.current,
    })
    expect(f.adoption(prepared.workspaceId)).toBeNull()
    expect((await f.publish(prepared)).ok).toBe(true)
    expect(await f.outputHistory()).toBe(histories.current)
    expect(f.adoption(prepared.workspaceId)?.adoptedHistoryNumber).toBe(histories.current)
    expect(f.adoption(prepared.workspaceId)?.fieldSha256).toBe(
      createHash("sha256")
        .update(await readFile(join(f.currentRoot() ?? "", labelPath)))
        .digest("hex"),
    )
    expect(await f.fixture.sourceHashes()).toEqual(sourceHashes)
  })

  test("newer_xlsx_supersedes_db_without_absorbing_protection", async () => {
    // Given
    const f = await latestFixture()
    fixture = f
    const first = await f.prepare()
    if (first.kind !== "ready") throw new Error(first.kind)
    await f.publish(first)
    const previous = f.adoption(first.workspaceId)
    await f.xlsx(histories.current)
    // When
    const next = await f.prepare()
    // Then
    expect(next.kind).toBe("ready")
    if (next.kind !== "ready") return
    await f.publish(next)
    expect(await f.outputHistory()).toBe(histories.current)
    expect(f.adoption(next.workspaceId)).toMatchObject({
      adoptedHistoryNumber: histories.current,
      status: "active",
    })
    expect(previous).not.toBeNull()
    expect(f.ledger().getAdoption(previous?.id ?? "missing")?.status).toBe("superseded")
  })

  test("db_survives_individual_output_original_fallback_xlsx_catchup_and_restart", async () => {
    // Given
    const f = await latestFixture()
    fixture = f
    await f.current(histories.current)
    const first = await f.prepare()
    if (first.kind !== "ready") throw new Error(first.kind)
    await f.publish(first)
    await f.xlsx(histories.current)
    const catchup = await f.prepare()
    if (catchup.kind !== "ready") throw new Error(catchup.kind)
    await f.publish(catchup, secondaryPath)
    await f.xlsx(histories.xlsx)
    await f.restart()
    // When
    const resumed = await f.prepare()
    // Then
    expect(resumed.kind).toBe("ready")
    if (resumed.kind !== "ready") return
    expect(resumed.effectiveHistories.get(labelPath)).toMatchObject({
      historyNumber: histories.current,
    })
    expect(f.adoption(resumed.workspaceId)?.status).toBe("active")
    await f.publish(resumed, labelPath)
    expect(await f.outputHistory()).toBe(histories.current)
  })

  test.each([
    ["equal", "2026-08-25", null],
    ["overlap", "2026-08-24", "2026-08-29"],
    ["touching", "2026-08-20", "2026-08-25"],
  ] as const)("%s_dates_resolve_without_asking", async (_name, start, end) => {
    // Given
    const f = await latestFixture()
    fixture = f
    await f.current(histories.current)
    f.periods.set(histories.current, [start, end])
    // When
    const result = await f.prepare()
    // Then: equally valid verified numbers no longer block (2026-10-29 owner decision).
    expect(result.kind).toBe("ready")
    if (result.kind === "ready") await result.cleanup()
  })

  test.each(["network_failure", "malformed_response", "unknown_record"] as const)(
    "%s_leaves_prior_db_unchanged",
    async (kind) => {
      // Given
      const f = await latestFixture()
      fixture = f
      const first = await f.prepare()
      if (first.kind !== "ready") throw new Error(first.kind)
      await f.publish(first)
      const previous = f.adoption(first.workspaceId)
      await f.xlsx(histories.current)
      f.failures.set(histories.xlsx, { kind })
      // When
      const next = await f.prepare()
      // Then
      if (kind === "unknown_record") {
        expect(next.kind).toBe("ready")
        if (next.kind === "ready") {
          expect(next.effectiveHistories.get(labelPath)?.kind).toBe("blocked")
          await f.publish(next)
        }
      } else expect(next).toMatchObject({ kind: "blocked", reason: "provider_unavailable" })
      expect(previous).not.toBeNull()
      expect(f.adoption(first.workspaceId)).toEqual(previous)
    },
  )

  test("a_later_label_lookup_failure_does_not_advance_an_earlier_valid_candidate", async () => {
    // Given
    const f = await latestFixture()
    fixture = f
    const first = await f.prepare()
    if (first.kind !== "ready") throw new Error(first.kind)
    await f.publish(first)
    const previous = f.adoption(first.workspaceId, secondaryPath)
    const laterPorkHistory = "912016900164"
    await f.current(laterPorkHistory)
    await f.xlsx(histories.current)
    f.failures.set(laterPorkHistory, { kind: "network_failure" })
    // When
    const next = await f.prepare()
    // Then
    expect(next).toMatchObject({ kind: "blocked", reason: "provider_unavailable" })
    expect(f.adoption(first.workspaceId, secondaryPath)).toEqual(previous)
  })

  test.each([
    ["2026-09-02", null],
    ["2026-08-31", "2026-09-02"],
  ] as const)("future_slaughter_%s_%s_never_advances_db", async (start, end) => {
    // Given
    const f = await latestFixture()
    fixture = f
    const first = await f.prepare()
    if (first.kind !== "ready") throw new Error(first.kind)
    await f.publish(first)
    const previous = f.adoption(first.workspaceId)
    await f.xlsx(histories.current)
    f.periods.set(histories.current, [start, end])
    // When
    const next = await f.prepare()
    if (next.kind !== "ready") throw new Error(next.kind)
    const result = await f.publish(next)
    // Then
    expect(result).toMatchObject({
      ok: true,
      modifiedFiles: [],
      failedFiles: expect.arrayContaining([
        expect.objectContaining({
          relativePath: labelPath,
          reason: "manufacturing_before_slaughter",
        }),
      ]),
    })
    expect(f.adoption(first.workspaceId)).toEqual(previous)
  })

  test("source_race_after_preparation_never_advances_db", async () => {
    // Given
    const f = await latestFixture()
    fixture = f
    const first = await f.prepare()
    if (first.kind !== "ready") throw new Error(first.kind)
    await f.publish(first)
    const previous = f.adoption(first.workspaceId)
    await f.xlsx(histories.current)
    const next = await f.prepare()
    if (next.kind !== "ready") throw new Error(next.kind)
    await writeFile(
      join(f.fixture.labelFolder, labelPath),
      makeEditableLafxTestFixture(histories.correction),
    )
    // When
    const result = await f.publish(next)
    // Then
    expect(result).toMatchObject({ ok: false, error: { kind: "source_changed" } })
    expect(f.adoption(first.workspaceId)).toEqual(previous)
  })

  test.each(["legacy_published", "legacy_partial", "absorbed"] as const)(
    "%s_db_history_survives_older_current_and_xlsx",
    async (legacy) => {
      // Given
      const f = await latestFixture()
      fixture = f
      await f.xlsx(histories.current)
      const first = await f.prepare()
      if (first.kind !== "ready") throw new Error(first.kind)
      await f.publish(first)
      if (legacy === "legacy_partial") {
        const partial = await f.prepare()
        if (partial.kind !== "ready") throw new Error(partial.kind)
        await f.publish(partial, secondaryPath)
      }
      if (legacy !== "absorbed") await f.legacyWithoutAdoptions()
      else {
        for (const relativePath of [labelPath, secondaryPath]) {
          const adoption = f.adoption(first.workspaceId, relativePath)
          if (adoption === null) throw new Error("Missing adoption")
          f.ledger().settleAdoption({ adoptionId: adoption.id, status: "absorbed" })
        }
      }
      await f.current(histories.original)
      await f.xlsx(histories.xlsx)
      // When
      const next = await f.prepare()
      // Then
      expect(next.kind).toBe("ready")
      if (next.kind !== "ready") return
      expect(next.effectiveHistories.get(labelPath)).toMatchObject({
        historyNumber: histories.current,
      })
      await f.publish(next)
      expect(f.adoption(next.workspaceId)?.adoptedHistoryNumber).toBe(histories.current)
    },
  )

  test("older_app_correction_cannot_override_newer_xlsx", async () => {
    // Given
    const f = await latestFixture()
    fixture = f
    // When
    const next = await f.prepare(histories.original)
    // Then
    expect(next.kind).toBe("ready")
    if (next.kind !== "ready") return
    expect(next.effectiveHistories.get(labelPath)).toMatchObject({ historyNumber: histories.xlsx })
    await f.publish(next)
    expect(f.adoption(next.workspaceId)?.adoptedHistoryNumber).toBe(histories.xlsx)
  })

  test("domestic_lot_overlapping_the_xlsx_history_resolves_without_asking", async () => {
    // Given
    const f = await latestFixture()
    fixture = f
    const lot = "L112345678901"
    await f.current(lot)
    const domestic = createMtraceOpenApiGateway({
      serviceKey: "synthetic-key",
      fetcher: async (url) => {
        const request = new URL(String(url))
        const number = request.searchParams.get("traceNo") ?? ""
        const cattle = number.startsWith("0")
        const tag = cattle ? "cattleNo" : "pigNo"
        const items =
          request.searchParams.get("optionNo") === "9"
            ? ["112345678901", "112345678902"]
                .map((member) => `<item><lotNo>${lot}</lotNo><pigNo>${member}</pigNo></item>`)
                .join("")
            : `<item><${tag}>${number}</${tag}><butcheryYmd>${number.endsWith("902") ? "20260829" : "20260820"}</butcheryYmd></item>`
        return new Response(
          `<response><header><resultCode>00</resultCode></header><body><items>${items}</items></body></response>`,
        )
      },
    })
    // When
    const result = await f.prepare(
      undefined,
      createRoutedHistoryGateway({ meatWatchImport: f.provider, mtraceDomestic: domestic }),
    )
    // Then: XLSX 25-Aug overlaps the lot's 20..29-Aug interval; both are verified numbers.
    expect(result.kind).toBe("ready")
    if (result.kind === "ready") await result.cleanup()
  })
})
