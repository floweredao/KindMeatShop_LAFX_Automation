# RENDERER KNOWLEDGE BASE

## OVERVIEW

Sandboxed React renderer for the Korean label-safety console. It presents desktop results
and collects operator intent; privileged work goes through `window.kindMeatDesktop`.

## STRUCTURE

```text
src/
├── main.tsx              # Mount, route/theme selection, CSS import order
├── ProductApp.tsx        # Product-level state and async bridge calls
├── routing.ts            # Product/showcase/browser-scenario route selection
├── product-scenarios.ts  # Browser-only typed API scenarios
├── views/                # Settings and validation screen composition
├── components/           # Reusable documented primitives
├── showcase/             # Primitive states outside production navigation
└── styles/               # tokens → base → primitives → shell → validation → settings → dialogs → showcase
```

## WHERE TO LOOK

| Task | Location |
|------|----------|
| Snapshot/settings/run state | `ProductApp.tsx` |
| Validation readiness and results | `views/ValidationView.tsx` |
| Settings and connection UI | `views/SettingsView.tsx` |
| Navigation/focus shell | `components/AppShell.tsx` |
| Async primary action states | `components/ActionButton.tsx` |
| Status/readiness/feedback primitives | `components/Status.tsx`, `Readiness.tsx`, `Feedback.tsx` |
| Primitive state reference | `showcase/PrimitiveShowcase.tsx` |
| Semantic values and layout | `styles/tokens.css`, `styles/shell.css`, per-screen layers |

## CONVENTIONS

- `ProductApp` coordinates view, snapshot, draft settings, validation mode, action state,
  and bridge failures. Views compose screens; components provide reusable primitives.
- The real preload bridge has priority. Browser and notice-scenario APIs exist for isolated
  rendering and capture and remain typed as `KindMeatDesktopApi`.
- Route changes synchronously update the view, reset main scroll, and focus `#main-content`.
- New primitive states appear in the showcase before product composition.
- Keep the CSS import order in `main.tsx`; later layers intentionally refine earlier ones.
- Components consume semantic variables. Raw palette values stay in `tokens.css`.
- Korean body copy remains legible and wrapping; history numbers remain selectable and
  use the documented monospaced treatment.
- Interactive states retain visible focus, 44px targets, keyboard operation, and adjacent
  guidance for disabled actions.
- Desktop UI tests use `userEvent`, role/name queries, and async `findBy*`/`waitFor`.

## ANTI-PATTERNS

- No `process`, filesystem, Node path, Electron, or raw IPC access.
- No safety decision inferred from color; status includes icon, word, and explanation.
- No second primary submit path when switching bulk/individual mode.
- No decorative motion, motion-only meaning, or animation without reduced-motion behavior.
- No nested scroll regions; `main` owns vertical scrolling.
- No card-inside-card depth, glow, glassmorphism, emoji warning, or ad hoc raw colors.
- No fixed sleeps, class-name assertions, or `fireEvent` when observable user behavior can
  be exercised with `userEvent`.
