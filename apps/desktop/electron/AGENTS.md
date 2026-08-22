# ELECTRON BOUNDARY KNOWLEDGE BASE

## OVERVIEW

Trust boundary between the renderer and privileged desktop/core behavior. Main owns dialogs,
settings, validation, navigation policy, and permissions; preload exposes enumerated methods.

## WHERE TO LOOK

| Task | Location | Notes |
|------|----------|-------|
| Shared wire shapes | `contracts.ts` | Settings, connection, requests, results, desktop API |
| Runtime request parsing | `ipc-contract.ts` | Strict Zod union for validation mode |
| Main handlers/window | `main.ts` | `kindmeat:` channels and sandboxed BrowserWindow |
| Renderer bridge | `preload.ts` | Single `kindMeatDesktop` global |
| URL/QA restrictions | `security-policy.ts` | Pure, directly tested policy functions |
| Settings transaction | `settings-store.ts` | Temporary file, backup, restore, mode `0o600` |
| Core adaptation | `validation-adapter.ts` | Dependency injection and Korean error serialization |
| Regression tests | `../tests/electron-boundaries.vitest.ts`, `../tests/validation-adapter.vitest.ts` | |

## CONVENTIONS

- A changed bridge capability updates the contract, main handler, preload method, renderer
  declaration/consumer, and boundary tests together.
- Parse every renderer-supplied payload before use. Validation requests reject extra keys.
- IPC results are plain serializable desktop shapes; `Temporal` and core error unions are
  converted in `validation-adapter.ts`.
- Keep `errorMessage` exhaustive with `never`; a new core error kind must force adapter work.
- Production time, session ID, and gateway are grouped in injectable adapter dependencies.
- `BrowserWindow` remains isolated, sandboxed, and without Node integration.
- Window opens and permission requests are denied; navigation and redirects share the same
  allowlist decision.
- Development renderer URLs are credential-free loopback HTTP and disabled when packaged.
- The QA bridge is unpackaged-only, absolute, `.mjs`, under real `<root>/.omo/qa`, and
  rejected if path or file identity crosses the allowed root.
- Settings reads restore `.bak` before parsing. Writes use temp → backup → replacement and
  roll back the previous file if publication fails.

## ANTI-PATTERNS

- No generic `invoke(channel, ...args)` passthrough and no raw `ipcRenderer` exposure.
- No unparsed object payload because it came from an internal renderer.
- No filesystem, `Error`, stack, or Node object crossing to the renderer.
- No weakening loopback, navigation, permission, symlink, or QA-bridge checks for local ease.
- No plain overwrite of `settings.json`; preserve backup/restore semantics.
- No logging or fixture capture of real MeatWatch system IDs or responses.
