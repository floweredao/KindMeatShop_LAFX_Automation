# DESKTOP APP KNOWLEDGE BASE

## OVERVIEW

Electron shell around the core engine. Main owns privileged operations and core invocation;
the sandboxed React renderer owns presentation and interaction through a typed preload API.

## STRUCTURE

```text
apps/desktop/
├── electron/        # Main, preload, IPC contracts, security, persistence, core adapter
├── src/             # Renderer entry, product state, views, primitives, CSS, showcase
├── qa/              # Real Electron/browser probes and development bridge
├── tests/           # Vitest/jsdom renderer, adapter, and boundary regressions
├── DESIGN.md        # UI/accessibility/responsive contract
├── vite.config.ts   # Renderer build rooted here
└── vitest.config.ts # Desktop test discovery and jsdom setup
```

Read `electron/AGENTS.md` or `src/AGENTS.md` before changing either side of the boundary.

## WHERE TO LOOK

| Task | Location |
|------|----------|
| Process startup and IPC registration | `electron/main.ts` |
| Shared desktop contracts | `electron/contracts.ts`, `electron/ipc-contract.ts` |
| Core workflow adapter | `electron/validation-adapter.ts` |
| Renderer composition | `src/main.tsx`, `src/ProductApp.tsx` |
| Screens and primitives | `src/views/`, `src/components/` |
| Visual/accessibility rules | `DESIGN.md`, `src/styles/`, `src/showcase/` |
| Security and persistence regressions | `tests/electron-boundaries.vitest.ts` |
| Renderer behavior | `tests/product-app.vitest.tsx`, `tests/showcase.vitest.tsx` |
| Real-surface evidence | `qa/` |

## CONVENTIONS

- Electron main/preload and renderer have separate strict TypeScript programs. Both must
  pass `typecheck:desktop`.
- Preload builds as CJS; Electron main builds as ESM. Keep the package-script formats.
- Desktop tests are `*.vitest.ts[x]` under `tests/` and run in the configured jsdom setup.
- Core safety logic stays in root `src/`; `electron/validation-adapter.ts` is the bridge.
- `DESIGN.md` is authoritative for tokens, component states, spacing, motion, responsive
  behavior, Korean copy, and accessibility.
- QA `.mjs` runners drive real Electron/browser surfaces; TypeScript bridges are bundled
  by their package script into ignored `.omo/qa/`.

## ANTI-PATTERNS

- Do not import Electron or Node APIs into renderer code.
- Do not duplicate validation, expiry, matching, or output-safety rules in UI state.
- Do not mix Bun core tests and Vitest desktop tests.
- Do not treat browser scenario fakes as proof of Electron behavior.
- Do not report NSIS installation or Label Artist-II open/print verification from macOS.

## COMMANDS

```bash
bun run dev:desktop
bun run build:desktop
bun run typecheck:desktop
bun run test:desktop
bun run qa:desktop:happy-path
bun run qa:desktop:meatwatch
bun run package:windows
```
