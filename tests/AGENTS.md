# CORE TEST KNOWLEDGE BASE

## OVERVIEW

Bun regression suite for core policies, binary edits, filesystem safety, and complete
validation sessions. Fixtures are synthetic; tests do not use Electron or the network.

## WHERE TO LOOK

| Task | Location | Notes |
|------|----------|-------|
| Synthetic LAFX documents | `lafx-test-fixture.ts` | Valid headers, text entities, legacy headings, vendor geometry |
| Session filesystem/XLSX setup | `session-test-support.ts` | Temp trees, workbooks, hashes, injected gateways |
| Successful orchestration | `validation-session.test.ts` | Matched, unmatched, individual, and cold-label flows |
| Fail-closed orchestration | `validation-session-failures.test.ts` | Source drift, lookup failure, unsafe output |
| No-output success | `validation-session-skipped-only.test.ts` | Completed sessions without writable patches |
| Binary preservation | `lafx-byte-audit.test.ts`, `lafx-copy-editor.test.ts` | Allowed spans versus untouched bytes |
| Publication/rollback | `patched-label-output.test.ts`, `patched-label-swap.test.ts` | Rename order, archive, recovery paths |
| XLSX boundaries | `xlsx-reader.test.ts`, `xlsx-reader-limits.test.ts` | ZIP limits and semantic table extraction |

## CONVENTIONS

- Core tests import `describe`, `expect`, and `test` from `bun:test`.
- Names describe behavior in snake_case; bodies commonly separate `// Given`, `// When`,
  and `// Then`.
- Import the focused source module directly. Several safety helpers intentionally are not
  exported by `src/index.ts`.
- Build LAFX bytes through named builders in `lafx-test-fixture.ts`; keep record lengths,
  geometry, and the 320-byte header valid in one place.
- `createSessionFixture` owns real temporary directories and ExcelJS workbooks. Always pair
  it with `removeSessionFixture` in `finally`.
- Capture `fixture.sourceHashes()` before a session and compare after it when testing the
  no-source-mutation guarantee.
- Inject MeatWatch behavior through `createFixtureGateway` or `createFailingGateway`.
  Assert the returned `lookups` array when lookup set/order matters.
- Use `beforeLookup` to trigger deterministic mid-session source changes.
- Use fixed `Temporal.PlainDate` values; wall-clock time is not part of these contracts.
- Assert full ordered result lists where order is observable: modified files, failures,
  patches, and rename calls.

## ANTI-PATTERNS

- No real shop workbooks, labels, IDs, or production gateway calls.
- No fixed sleeps or polling. Trigger the exact injected hook or await the operation.
- No inline ad hoc binary layouts when a shared fixture builder can express the case.
- No cleanup after the assertion path only; a failed assertion must still remove temp data.
- No tests that assert only `result.ok` for publication behavior. Check paths, file lists,
  bytes/hashes, and preserved recovery state as applicable.
- No React, IPC, or jsdom cases here; those belong to `apps/desktop/tests/*.vitest.ts[x]`.
