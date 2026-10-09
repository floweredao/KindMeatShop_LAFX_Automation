# PROJECT KNOWLEDGE BASE

**Generated:** 2026-08-23
**Commit:** 7e50582
**Branch:** main

## OVERVIEW

Windows desktop safety tool for reconciling livestock-history XLSX data with BIXOLON
Label Artist-II `.lafx` labels. A strict TypeScript core prepares verified replacements; an
Electron/React shell drives the workflow through a narrow preload API.

## STRUCTURE

```text
KindMeatShop_LAFX_Automation/
├── src/                         # Core validation, LAFX editing, transactional output
├── tests/                       # Bun core regression tests and binary/XLSX fixtures
├── apps/desktop/
│   ├── electron/                # Main process, preload, IPC, settings, security
│   ├── src/                     # React renderer, components, views, CSS layers
│   ├── qa/                      # Real Electron/browser probes and evidence capture
│   └── tests/                   # Vitest/jsdom desktop and boundary tests
├── docs/MEATWATCH_API.md        # Pinned external REST contract and failure mapping
├── Version_History.md           # Supported legacy label variants and release scope
└── package.json                 # Single command and packaging source of truth
```

## WHERE TO LOOK

| Task | Location | Notes |
|------|----------|-------|
| Public core API | `src/index.ts` | Barrel exports; several safety helpers stay internal |
| End-to-end validation | `src/validation-session.ts` | Main scan → match → lookup → verify → publish flow |
| XLSX ingestion | `src/xlsx-reader.ts`, `src/inventory-table.ts` | ZIP limits, semantic headers, typed rows |
| Label discovery/matching | `src/label-inventory.ts`, `src/label-matching.ts` | Filename parsing and ambiguity blocking |
| LAFX inspection/editing | `src/lafx-*.ts`, `src/patched-label-preparation.ts` | Binary bounds, editable spans, byte audit |
| Output safety | `src/patched-label-{path-safety,recovery,swap,output}.ts` | Canonical paths, recovery, atomic publication |
| MeatWatch integration | `src/meatwatch-gateway.ts`, `docs/MEATWATCH_API.md` | Fixed endpoint, strict response contract |
| Desktop process boundary | `apps/desktop/electron/` | IPC, dialogs, persistence, navigation policy |
| Product UI | `apps/desktop/src/ProductApp.tsx`, `apps/desktop/src/views/` | Renderer orchestration and screens |
| UI contract | `apps/desktop/DESIGN.md` | Tokens, accessibility, responsive behavior, accepted debt |
| Core fixtures | `tests/lafx-test-fixture.ts`, `tests/session-test-support.ts` | Synthetic binaries, workbooks, temp trees, gateways |
| Packaging/QA | `package.json`, `apps/desktop/qa/` | Windows NSIS build and real-surface probes |

## CODE MAP

LSP reference counts include declarations.

| Symbol | Type | Location | Refs | Role |
|--------|------|----------|-----:|------|
| `runValidationSession` | function | `src/validation-session.ts:92` | 22 | Core workflow coordinator |
| `createSessionFixture` | function | `tests/session-test-support.ts:19` | 24 | Shared filesystem/XLSX integration fixture |
| `DesktopSettings` | type | `apps/desktop/electron/contracts.ts:1` | 27 | Cross-process settings contract |
| `runDesktopValidation` | function | `apps/desktop/electron/validation-adapter.ts:120` | 11 | Desktop-to-core adapter |
| `createDesktopHistoryGateway` | function | `apps/desktop/electron/validation-adapter.ts:36` | 6 | Production gateway construction |
| `ProductApp` | function | `apps/desktop/src/ProductApp.tsx:29` | 4 | Renderer state and workflow root |

AST export mapping shows the densest contracts in `src/` (145 export declarations),
`apps/desktop/electron/contracts.ts` (9 exported cross-process types), and renderer
components (20 named component exports).

## CONVENTIONS

- Bun owns install, build, core tests, and package scripts; desktop tests use Vitest.
- TypeScript uses ESM and explicit local `.ts`/`.tsx` import suffixes.
- Compiler scopes are split: root `tsconfig.json`, desktop renderer config, desktop Electron config.
- Biome is the formatter/linter: 2 spaces, 100 columns, double quotes, no semicolons.
- Named exports only. Vite/Vitest config default exports require the local `biome-ignore`.
- Type-only dependencies use `import type`; public data is normally `readonly`.
- Expected failures are discriminated result unions. Untrusted IPC/API/file data is parsed at boundaries.
- Core tests are `tests/*.test.ts` with `bun:test`; desktop tests are `*.vitest.ts[x]` in jsdom.
- Desktop adapters and tests intentionally import focused core modules directly, not only `src/index.ts`.
- 한국어 문서 이름은 README-ko.md로 통일한다.

## ANTI-PATTERNS (THIS PROJECT)

- Never mutate the real development `sources/` or private immutable template baselines.
  Production updates the explicitly selected active label folder only through the managed
  pre-change backup, verified replacement and recovery protocol authorized by the user.
- Never choose among ambiguous XLSX/label matches; ambiguity blocks the operation.
- Never publish after source mutation, unsafe path overlap, failed recovery, or untrusted MeatWatch data.
- Never delete interrupted-run temporary/recovery artifacts to force progress; report the path and stop.
- Never make the MeatWatch host/path configurable or accept undocumented date/response shapes.
- Never commit real store XLSX/LAFX data, MeatWatch system IDs, Mtrace API keys, EXEs, or release ZIPs.
- Never expose filesystem or Node primitives to the renderer; use the typed preload contract.

## UNIQUE STYLES

- LAFX writes are span-limited and followed by a byte-preservation audit outside approved fields.
- Production keeps one active folder and filenames; application-managed templates, backups and
  file/ledger recovery evidence stay outside it. Never truncate live labels or discard interrupted
  evidence to force progress. Legacy separate-output publication remains an internal compatibility path.
- Expiry follows the explicit duration printed in the label, capped by verified slaughter dates.
  Missing XLSX products use verified label/DB candidates, not a forced product link or unverified
  date-only output.
- Mtrace domestic lookup uses the fixed official HTTP `traceNoSearch` OpenAPI with the general
  authentication key issued by 공공데이터포털 for dataset `15058923`; option 3 reads slaughter
  data, option 9 expands lots, and every constituent is validated before choosing the earliest
  slaughter date.
- Legacy label headings and removable weight/usage annotations are explicit allowlists.
  Product names remain exact unless an operator registers a compatible link; fuzzy matching stays blocked.
- UI safety states use icon, text, and explanation together; color is never the sole signal.

## COMMANDS

```bash
bun install --frozen-lockfile
bun run check
bun run audit
bun test
bun run test:desktop
bun run typecheck
bun run typecheck:desktop
bun run dev:desktop
bun run build:desktop
bun run qa:meatwatch:official
bun run qa:mtrace:official
bun run package:windows
```

## DELIVERY

- Do not email release artifacts unless the user explicitly asks to restore email delivery.
- Every completed Windows release must provide two separate ZIP archives: an installer ZIP containing the NSIS setup executable and a portable ZIP containing the unpacked application.
- Record every code, behavior, configuration, and release-workflow change in `Version_History.md` before delivery.
- Manage versions autonomously using semantic versioning: choose patch, minor, or major from scope and compatibility, and keep `package.json`, `Version_History.md`, Git tags, and release artifacts synchronized.
- Whenever the version changes, build and verify both ZIP archives and publish the matching GitHub tag and release; stop without email unless explicitly requested.
- Publish every GitHub release manually. Never create, restore, invoke, or recommend a tag-triggered
  release workflow, signed-tag gate, Authenticode gate, or automatic release publisher unless the
  user explicitly reverses this policy.
- The manual release sequence is fixed: push `main`; require the exact commit's Windows safety
  workflow to pass; download its `windows-x64` artifact; verify the manifest and both ZIP hashes;
  create and push the annotated version tag; then run `gh release create` with the installer ZIP,
  portable ZIP, and `SHA256SUMS.txt`. Download the published assets and byte-compare them before
  reporting completion.

## NOTES

- `bun run check` is the complete in-repository gate; `bun run audit` separately reports
  dependency advisories and must be reviewed before release. The Windows safety workflow runs
  both checks with packaging, archive verification, fuse verification, application launch, SQLite
  smoke verification, and artifact upload on `main` and pull requests. Tag pushes do not publish
  releases.
- Windows x64 is the distribution target. macOS cannot verify the final Label Artist-II open/print handoff.
- Renderer and Electron bundles land in ignored `apps/desktop/dist*`; installers land in `release/`.
- `.omo/` is ignored and may contain local QA evidence; it is not product source.
