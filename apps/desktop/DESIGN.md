# KindMeat Label Safety Desktop Design — "Label Print Workbench" (v2)

This contract replaces the v1 "calm safety console" (left rail, white cards). v2 is a full
redesign of the renderer: new tokens, a top command bar shell, a two-column validation workbench,
an indexed settings page, and restyled dialogs. Product behavior, copy semantics, safety rules and
the preload boundary are unchanged.

## 0. Research log

### StyleGallery (local package `$(npm root -g)/stylegallery`, queried through `stylegallery` and `stylegallery-material`)

- `stylegallery-material search "desktop app shell sidebar workbench"` → `patterns/viewport-shell/scroll-body-shell.md`,
  `fixed-sidenav-shell.md`, `patterns/split-sidebar/sidebar.md`.
- `search "operational dashboard console"` → `recipes/dashboard.md`, `patterns/viewport-shell/panel-layout.md`.
- `search "wizard stepper task flow"` → `recipes/form-flow.md`, `recipes/command-surface.md`.
- `search "master detail list"` → `recipes/list-detail.md`, `patterns/split-sidebar/list-detail.md`.
- `search "dialog modal overlay"` → `patterns/overlay-exception/overlay-stack.md`.
- Adopted **Command Surface recipe** for the shell: a stable command region outside the body scroll
  container, primary commands before secondary ones, command rows that wrap at narrow widths
  instead of resizing the shell.
- Adopted **scroll-body-shell**: the shell is a fixed-height grid; `main` is the one named scroll owner.
- Adopted **sidebar (split-sidebar)** for the validation workbench: a fixed-basis control column
  beside a fluid results column that wraps below it when the container is narrow.
- Adopted **SaaS Settings recipe** for settings: an in-page section index plus a constrained content
  column; sections are semantic regions with headings; no independent scrolling except the named
  exclusion-list exception.
- Adopted **Expression / Warm Print direction** as the art direction starting point: warm paper
  ground, ink text, one spot color, mono small-caps labels preceded by a hairline rule, flat
  surfaces with minimal radius, visible 1px rules instead of shadows. Its web fonts and huge display
  sizes were rejected: the app is offline on Windows and Korean legibility wins.
- Design Engineering `interface-craft.md`: every expressive detail must map to a task state; the
  signature below is the only decorative move.

### Carried over from v1 research

The 친절정육점 BI (official `#FE5000`, wordmark and smile curve unchanged), personas (busy
employee with low file-tool confidence; keyboard/200% zoom/reduced-motion operator), and the
rule that safety meaning never depends on color alone.

## 1. Atmosphere and signature

Atmosphere: **a label printer's workbench** — warm paper, ink, rules, and printed-ticket detail.

Signature: the **run ticket**. The validation action lives in a panel drawn like a printed label
stub: a dashed perforation rule across its top edge, mono serial-style step numbers (`01`, `02`, …),
and the single primary action at full panel width. Nothing else on screen uses the perforation.

Anti-references: dark dashboards, glass/glow, gradients, food imagery, cards inside cards,
colored accent stripes on rounded surfaces, emoji or color-only warnings.

## 2. Token system (`styles/tokens.css`)

| Token | Value | Usage |
|---|---|---|
| `--paper` | `#F5F0E8` | App ground |
| `--paper-inset` | `#ECE4D7` | Inset rows, hover wash, table headers |
| `--sheet` | `#FFFCF7` | Panels, dialogs, inputs |
| `--ink` | `#1D1714` | Primary text |
| `--ink-dim` | `#5C5048` | Secondary text (≥ 6.5:1 on paper) |
| `--rule` | `rgb(29 23 20 / 16%)` | Hairlines |
| `--rule-strong` | `rgb(29 23 20 / 42%)` | Control boundaries (≥ 3:1) |
| `--spot` | `#C23A00` | Primary action fill, active tab ink, links |
| `--spot-hover` | `#A33000` | Hover |
| `--spot-wash` | `#FBE3D5` | Selected wash |
| `--spot-contrast` | `#FFFAF5` | Text on spot |
| `--brand` | `#FE5000` | Logo only |
| `--forbidden` / `--forbidden-wash` | `#B0202A` / `#F9E3E4` | Expired, blocked, destructive |
| `--warning` / `--warning-wash` | `#8A5000` / `#FBEBCB` | Near expiry, attention |
| `--success` / `--success-wash` | `#1E6A44` / `#E2F0E6` | Ready, completed |
| `--info` / `--info-wash` | `#285A86` / `#E3EDF6` | Neutral guidance |
| `--focus` | `#1D1714` outer + `#FFFCF7` inner | 2px + 2px double focus ring |
| `--scrim` | `rgb(29 23 20 / 58%)` | Modal isolation |

Light only. Components consume semantic variables; raw colors exist only in `tokens.css`.
State is shown by wash + icon + word, never by a colored side stripe.

### Approved single-folder workflow

- Employees configure one active label folder and an optional XLSX. Separate output/archive
  pickers, workspace IDs and workspace management are not employee tasks.
- The active folder and filenames stay unchanged across bulk and individual runs. Excluded,
  unselected and failed labels remain unchanged; their presence is not proof of verification.
- Internal templates, pre-change snapshots and recovery journals are application-managed data,
  separate from the executable installation and the employee's working folder.
- Backups are listed by time and affected labels. Restore requires an explicit confirmation,
  describes its scope, preserves a pre-restore backup and does not mark old results freshly verified.
- Product linking is optional when no exact XLSX product exists. Settings must still offer a
  deliberate way to register a link; ambiguous or unavailable saved links require resolution.
- Ordinary snapshot refreshes preserve API readiness. Each provider settles independently.
- Native dialogs, alerts and one primary button per screen. Restoring files must not receive
  initial dialog focus.

## 3. Typography

- Interface: `"Segoe UI Variable Text", "Segoe UI Variable", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif`.
- Mono (labels, step numbers, history numbers, paths): `"Cascadia Mono", "Consolas", "D2Coding", monospace`.
- Page display: 40/44, weight 700, tracking -0.03em (30/36 below 768px).
- Section title: 20/28, weight 700.
- Body: 16/24. Compact: 14/20 (Korean never below 14px, except mono labels at 12px uppercase Latin/numerals).
- Mono label (`.label-mono`): 12/16, uppercase, tracking 0.1em, `--ink-dim`, preceded by a 16px hairline.
- History numbers: mono, tabular figures, selectable.

## 4. Spacing, layout and scroll

- Base 4px; scale 4, 8, 12, 16, 20, 24, 32, 40, 48, 64. Radius: 2px controls, 4px panels, 999px pills.
- Minimum target 44×44px.
- **Shell** (`.app-shell`, grid rows `auto minmax(0,1fr)`, height `100dvh`):
  - `.command-bar` (the `<aside aria-label="주요 메뉴">` landmark, kept for semantics and tests):
    brand chip (48px square logo) + product name · `.nav-items` segmented tabs · right cluster with the
    split-folder button and `.nav-footer` status pill. Rules: bottom 1px `--rule`, `--sheet` fill.
  - `main#main-content.main-content` is the only vertical scroll owner. Content limiter 1320px, gutter 32px (16px narrow).
- **Validation page** (`.validation-workbench`): sidebar pattern — `.results-column` (fluid: this run's result,
  then completion history) followed by `.run-column` (400px run ticket: correction header, scope, primary action,
  perforation, then API note, source readiness and blocking alerts). DOM order equals visual order (results left,
  ticket right), so focus order follows reading order. Below 1100px it becomes one column in the same order. At
  ≥1100px wide and ≥760px tall the ticket is `position: sticky` inside `main`; it never scrolls on its own.
- **Settings page** (`.settings-layout`): section index (`.settings-index`, 200px, sticky, anchor links to section
  headings) + content column max 760px. Below 1024px the index becomes a wrapping row of links above content.
  A sticky `.settings-savebar` at the bottom of `main` holds `설정 저장` and the dirty/saved state text.
- Narrow (≤ 767px): command bar wraps to two rows (brand + status / full-width tabs); split-folder button moves
  under the tabs; all content one column; no horizontal scroll at 375px or 200% zoom.
- Named overflow exceptions: exclusion list `max-height: 320px; overflow-y: auto`; dialog bodies own overflow
  between fixed header/footer; completed-result file ledgers open in the bounded details dialog.

## 5. Component primitives and class contract

CSS layers, in import order: `tokens.css`, `base.css`, `primitives.css`, `shell.css`, `validation.css`,
`settings.css`, `dialogs.css`, `showcase.css`. Tests that inspect CSS load them through `tests/renderer-styles.ts`.

Shared primitives (`styles/primitives.css`): `.primary-action` (spot fill, 48px, full-width in the ticket),
`.secondary-button` (sheet fill, `--rule-strong` border), `.text-button`, `.icon-button`, inputs/selects/checkbox,
`.inline-alert[data-tone=info|warning|error|success]`, `.toast`, `.status-badge`, `.connection-banner[data-mode][data-source]`,
`.label-mono`, `.page-heading` (mono eyebrow + display h1 + description + bottom rule), `.panel` (sheet, 1px rule, 4px radius),
`.sr-only`, spinner.
Dialog shell (`styles/dialogs.css`): `dialog.app-dialog`, `.result-details-header`, `.result-details-content`, footer.

Class hooks queried by tests and QA scripts must keep their names: `.main-content`, `.nav-footer`, `.primary-action`,
`.settings-fields`, `.readiness-step`, `.readiness-copy-heading`, `.readiness-state`, `.connection-banner`,
`.notice-row`, `.work-summary`, `.result-details-content`, `.result-details-header`, `.history-review-body`,
`.history-review-form`, and `data-source` / `data-mode` / `data-tone` attributes.

| Primitive | Required states |
|---|---|
| `AppShell` / command bar | desktop, mid, narrow, disabled tab, active tab, long status |
| `PrimaryActionButton` | idle, hover, focus, pressed, disabled, loading, success, error |
| `ReadinessStep` (ticket step) | selected, ready, required, optional, invalid |
| `FileSettingField` | empty, selected, changed, unreadable, focus |
| `ConnectionBanner` | connected, unchecked, unconfigured, approval pending, contract unverified, checking |
| `NoticeList` / `NoticeRow` | populated, empty, loading; expired, warning, long Korean copy |
| `ValidationModeTabs`, `IndividualLabelPicker`, `ExclusionLabelList` | as v1 |
| `FileResultList`, `WorkSummary`, `CompletedResults` | modified, failed, empty, long nested paths |
| `LabelBackupSettings` | loading, empty, available, confirm, restoring, restored, blocked, stale |
| `InlineAlert` | info, warning, error, success |
| Dialogs | confirm, destructive, escape/close, bounded scroll |
| `Toast` | success, error; polite live region |

Icons: Lucide, one stroke width (1.75), 20px in controls, 24px in banners.

### Behavior contract (unchanged from v1)

The validation screen keeps one primary action. Mode controls change its scope without creating a
second submit path. `바꿔야 할 이력번호` is one mixed-severity list: an expired item uses the
forbidden icon and label, while a maximum expiry within three calendar months uses the warning icon
and label. Exact day counts remain visible in every row. Loading and blocked guidance stays in the
validation workbench without exposing a work-history panel. After successful completion,
`WorkSummary`, notices, and the modified/failed file ledger appear together before the workbench in
the bounded completed-results region. The connection-ready position changes to the non-interactive
`라벨 수정 완료` status, while the primary action changes to `새 라벨 수정 시작`. Persistent
completion history survives navigation, settings saves, new runs, renderer reloads, and app restarts.
An all-excluded run uses the forbidden treatment and `수정된 라벨 없음`, never the green completion
treatment. Replacement warnings remain visible in the work summary with the affected product and
exact remaining days instead of requiring the details dialog.
An unsafe-label block uses the error `InlineAlert` and names the first affected relative path. It
states whether the protected content, layout/style, image, or file structure differs from the
internal template, then presents recovery guidance for restoring a matching backup or explicitly
registering an intended replacement template. It must distinguish employee working files from
immutable internal evidence.
Only `완료 내역 초기화` removes completion metadata after an explicit warning; working labels,
backups, mappings, credentials, and settings are not deleted by this action. `현장 이력번호 정정` is a
secondary workbench action: choosing a loaded label and scanning or entering a number submits intent
immediately into one validation request without a second confirmation. The entered number is a
candidate, not an unconditional override: the routed API's slaughter period must be strictly later
than every competing period. Equal or overlapping latest periods block with an explanatory alert;
no default XLSX recommendation resolves this ambiguity. Persisted DB choices are labeled
`DB 기준·정정 반영` in counts and `DB 기준·정정 번호` in details.

Every label attempts XLSX matching first. The matched XLSX history, embedded current history,
persisted per-label DB history and app correction are date-verified candidates. A missing/blank XLSX
history does not discard the remaining candidates. Multiple product identities open a
category/product/origin selection dialog; the persisted binding stores identity and every run reads
the current XLSX candidate without assuming that source is the newest slaughter.
Candidates are grouped as bordered options with aligned category, product, and origin fields plus
a single explicit selection action.
`냉장/앞다리살` is pork, while non-cold `호주 앞다리살` is the approved imported-beef alias.
MeatWatch import and Mtrace domestic readiness are separate surfaces and providers never mask or
fallback into each other.
Mtrace domestic readiness uses the authenticated domestic lookup published by 공공데이터포털.
The settings surface asks
for the general authentication key issued by 공공데이터포털 for the
`축산물품질평가원_축산물통합이력정보` OpenAPI and masks it as a password. The API-KEY issued
from the Mtrace `오픈서비스 인증키 받기` screen is for `api.mtrace.go.kr` distribution reporting
and is rejected by this lookup endpoint. The public-data-portal key is never rendered as plaintext
or logged. The Electron settings store persists it only in the application user-data transactional
settings file.
The connection snapshot is advisory and never disables the primary action by itself. Starting a
validation retries the API lookup through the privileged fail-closed workflow; if verification still
fails, publication stops before any source or output file is changed and the operator receives the
specific recovery message.
The scope controls are locked for the full validation request. If the privileged rescan no longer
matches the list shown to the operator, publication is blocked and the renderer reloads the list
for explicit review. Settings navigation is also locked while settings are being saved, and the
bulk request binds the displayed list to the canonical source-folder path that produced it.
Bulk exclusions are configured only on the settings screen and persist for the active label set.
The validation screen reports the exclusion count but does not repeat the checklist.

## 6. Motion

- `--motion-fast` 120ms (press/hover), `--motion-state` 180ms (crossfade), `--motion-panel` 220ms (dialog).
- Easing `cubic-bezier(0.22, 1, 0.36, 1)`.
- Press: `scale(.985)` max; transform/opacity only. Dialog: opacity + 8px translateY.
- Reduced motion: ≤ 80ms, opacity only, static progress glyph.

## 7. Depth

- Separation by paper/sheet tone and 1px rules. No shadows except dialogs (`0 24px 64px rgb(29 23 20 / 28%)`).
- No card inside card: panels contain rows and rules, never nested panels.

## 8. Accessibility, content, and accepted debt

- Target: WCAG 2.2 AA.
- Every control has a visible label; icon-only controls require an accessible name.
- Focus order follows the visual order. Route changes focus the main heading.
- Status uses icon, word, and explanation, never color alone.
- Validation progress and completion use a persistent live region without stealing focus.
- Errors state the cause and exact recovery action in plain Korean.
- Disabled primary action is paired with adjacent text explaining how to enable it.
- Escape closes dialogs; Enter/Space activate buttons; no hover-only behavior.
- Forced-colors mode preserves selected scope, active route, focus, and status boundaries. High contrast, reduced motion, keyboard-only input, 200% zoom, and long Korean strings are verification cases.

Accepted implementation debt:

1. A Windows package and Label Artist-II Excel-link round trip cannot be verified on the current
   macOS host. Windows CI can build the package, but the real application handoff requires a
   Windows machine with Label Artist-II.
2. Authenticode certificate secrets are not available on the local host. The signed release
   workflow rejects publication until the repository secrets are configured.
3. File-association interception is not part of the first safe release. Direct opens inside
   Label Artist-II cannot be guaranteed to pass through this app.

## Architecture decision

Use Electron, React, and Vite in `apps/desktop/`.

- Electron reuses the existing TypeScript/ExcelJS backend without a second Rust or .NET implementation.
- The renderer is sandboxed and receives a narrow typed preload API only.
- File dialogs, settings persistence, and validation run in the Electron main process.
- The renderer never receives filesystem or Node.js primitives.
- Tauri was rejected for this increment because Rust is unavailable locally and would duplicate the validated TypeScript domain layer.
