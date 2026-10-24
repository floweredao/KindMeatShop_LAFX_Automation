# KindMeat Label Safety Desktop Design — "Cold Counter" (v3)

This contract replaces v2 "Label Print Workbench". The owner rejected v2: its cream paper ground,
burnt-orange spot color, uppercase English mono kickers ("LABEL SAFETY · FOLDER", "RUN TICKET") and
dashed ticket perforation read as generic AI output. They also didn't look like a butcher shop's label tool.

v3 takes its material from the shop and from the thing the program edits. The counter is stainless
and the cold room is cool light. The labels are white direct-thermal stock with black print, and the
only warm color is the meat and the shop's own mark. Product behavior, copy semantics, safety rules
and the preload boundary are unchanged.

## 0. Research log

Research ran as a mass-ulw workflow (`kms-redesign-v3-research`, six parallel lanes). Its reports are
kept under `.omo/evidence/redesign-v3/research/`. The Appllama MCP was not connected in this session,
so real-product references came from the web. The appllama-app-design method still governs the
work: study real references first, lock one accent, one grey family and one shape scale, run the
anti-slop count, and design full state cycles.

### StyleGallery (`$(npm root -g)/stylegallery`, `stylegallery` / `stylegallery-material` CLI)

- `expression/direction-brief.md` supplied the brief method: concrete values, the signature written
  first, one hot accent, at most three families, and a system font fallback checked with web fonts
  blocked. Its display-type scale and hero guidance were rejected because a workbench has no hero.
- `expression/directions/warm-print.md` is where v2 came from, almost token for token: the
  `#f4efe6` paper ground, the `#ff4a1c` spot and mono uppercase labels behind a hairline. It is
  magazine direction, and its material (paper) is not a butcher shop's. v3 does not use it.
- `expression/directions/nocturne-editorial.md` was rejected. Its own "Unsupported Absolutes"
  excludes data-dense and light-mode UI.
- `expression/techniques/grain-and-texture.md` was rejected. Texture on a verification screen is
  noise.
- Layout (`sg-layout` report): `recipes/command-surface.md` and
  `patterns/viewport-shell/scroll-body-shell.md` for the shell (fixed command region outside the one
  scroll owner, fixed-height header content), `patterns/in-line-grouping/split-nav.md` and
  `tab-strip.md` for the three destinations; `recipes/saas-settings.md`,
  `patterns/containment/content-limiter.md` and `patterns/split-sidebar/switcher.md` for settings;
  native `<dialog>` + scroll-body-shell rows + `patterns/in-line-grouping/cluster.md` for dialogs.
  `fixed-sidenav-shell.md` and `holy-grail.md` were rejected (a 16rem rail for three destinations;
  no scroll owner).
- Design Engineering and platform (`sg-engineering` report): `design-engineering/component-contract.md`
  (one state value per control), `loading-and-feedback.md` (success only after the authoritative
  result, uncertain outcomes labelled), `native-interaction-contracts.md` (native dialog, initial
  focus on a safe control), `text-input-and-internationalization.md` (IME Enter never submits),
  `platform-guides/windows-interaction.md` (native title bar, Windows control conventions),
  `preferences-and-accessibility.md` (forced colours, reduced motion, text scaling) and
  `adaptive-navigation.md`. Microsoft line-of-business guidance adds: one system font, opaque
  surfaces for dense data, and no invented visual register.

### Web references (captured by the research lanes; URLs in the reports)

- Meat-counter equipment and label software: DIGI SM-6000 (flat white/grey, one teal brand
  colour), BIXOLON Label Artist-II, CAS direct-thermal label printers, and scale label stock. The
  cue these share is equipment plainness, with white stock and black thermal print.
- Korean traceability and grading institutions: 축산물이력제 mtrace.go.kr (round seal plus a
  12-digit number), EKAPE ekape.or.kr (Pretendard, `#F8F9FB` cool panels, calm blue), MeatWatch,
  and the 한우자조금 board (black and white with one warm accent). They supply the institutional
  calm that says "checked against official data".
- Operational desktop tools: Fluent NavigationView (top navigation for five or fewer
  destinations), Fluent app-settings guidelines (settings cards, commands kept separate from
  preferences), the Fluent InfoBar (inline status that never floats), Fluent 2 colour (brand colour
  only on actions and selection), GitHub Actions run drill-down, Primer StateLabel, Polaris Badge,
  and the Carbon status-indicator pattern (icon, shape, colour and word together).

## 1. Direction and signature

- **Memory**: a white label row. The traceability number is printed in black like on the real
  label, and a stamp-shaped status says whether it was verified.
- **Signature**: tabular mono digits for every 이력번호 and date, like the printed label field the
  program edits. Since v3.2 they carry no box: the typeface alone marks them.
- **Material** (v3.2): Windows 11 neutral greys, white cards, near-black ink. Brand orange stays in
  the logo only.
- **Principles** (v3.2, 2026-10-24): Apple HIG general rules (importance order, one grouping signal
  per group, colour used sparingly with one meaning per hue) combined with Windows 11 / Fluent 2
  control conventions (accent-filled primary button, 4px controls and 8px cards and dialogs, top
  navigation with an accent selection pill, InfoBar-style inline status, black/white focus ring).
  Sources: HIG Layout, Color, Buttons, Dark Mode, Materials; Fluent 2 Layout and Color; Microsoft
  Learn content-basics, rounded-corner (geometry), Mica, InfoBar and Windows colour pages.
- **Banned**: cream, beige or paper tones; uppercase English eyebrows or kickers; ticket
  perforations; gradients; glow; glass; texture; emoji; pills; cartoon butcher imagery (awnings,
  cleavers, cows); red fills larger than a badge.

## 2. Token system (`styles/tokens.css`)

Raw values live only in `tokens.css`. Components use semantic names.

| Role | Token | Value | Note |
|---|---|---|---|
| Page ground | `--ground` | `#f3f3f3` | Windows base layer (Mica fallback); also the app bar |
| Panel | `--panel` | `#ffffff` | cards and dialogs |
| Sunk panel | `--panel-sunk` | `#f9f9f9` | control hover, dialog footer |
| Ink | `--ink` | `#1a1a1a` | |
| Secondary ink | `--ink-2` | `#5c5c5c` | 6.7:1 on white |
| Decorative line | `--line` | `#e3e3e3` | card edges, list row separators |
| Control stroke | `--control-stroke` / `--control-stroke-bottom` | `#d9d9d9` / `#c2c2c2` | Windows button edge, darker bottom |
| Strong line | `--line-strong` | `#8a8a8a` | text-box bottom edge |
| Accent (interactive) | `--accent` | `#005fb8` | Windows default accent: primary fill, selection pill, progress, text-box focus |
| Primary action | `--action` | `= --accent` | accent fill, white text |
| Verified | `--ok` / `--ok-tint` | `#0f7b0f` / `#dff6dd` | |
| Review | `--warn` / `--warn-tint` | `#9d5d00` / `#fff4ce` | |
| Blocked | `--block` / `--block-tint` | `#c42b1c` / `#fde7e9` | the only red |
| Neutral note | `--info` / `--info-tint` | `#5c5c5c` / `#f6f6f6` | informational InfoBar is neutral |
| Focus | `--focus` / `--focus-inner` | `#000000` / `#ffffff` | Windows focus visual |

One hue, one meaning (v3.2): blue only for interactive and selected things, red only for errors and
blocking, amber only for warnings, green only for success icons. Status colour sits on icons, words
and the single top-of-screen InfoBar; counts and body text stay ink. The previous v3 rule of a
butcher-red accent shared with the blocked state was removed because the same red meant both
"selected" and "failed".

Legacy v2 variable names (`--paper`, `--sheet`, `--spot`, …) are removed. New CSS must use v3 names.

**Dark and increased contrast** (v3.2): `tokens.css` declares `color-scheme: light dark` and a
`prefers-color-scheme: dark` variant of every semantic token (ground `#202020`, panel `#2b2b2b`,
ink `#ffffff`, accent `#60cdff` with black text, desaturated status hues with the same meanings).
The logo is a transparent wordmark (`public/brand/kind-meat-shop-wordmark.png`) that sits directly
on the app bar in both modes; there is no white plate. `prefers-contrast: more` strengthens
secondary ink, lines and control strokes.

## 3. Typography

- Family: `"Pretendard", "Segoe UI Variable Text", "Segoe UI", "Malgun Gothic", "Apple SD Gothic
  Neo", "Noto Sans KR", system-ui`. The app is offline and no web font is required. Malgun Gothic
  (Windows) and Apple SD Gothic Neo (macOS) carry the Korean.
- Numbers: `"Cascadia Mono", Consolas, Menlo, "D2Coding"` with tabular digits, only for 이력번호,
  dates, counts, paths and file names. Mono is never used for Korean labels or headings.
- Scale: title 24/32 bold (one per screen), heading 17/24 bold, body 15/22, caption 13/18, label
  12/16 semibold normal case. Counts are 28px mono. Nothing is uppercased; Korean needs no tracking.
- Korean wrapping: `word-break: keep-all`, `line-break: strict`, `overflow-wrap: anywhere` for
  paths.

## 4. Layout, spacing and scroll

- 4px base grid (`--space-1` … `--space-12`). Gutter 32px, or 16px at ≤767px. Content max 1120px,
  centred; the app bar uses the same centred width so its edges line up with the page on wide
  windows (StyleGallery `patterns/centering/center.md`).
- **Shell** (`AppShell`, `styles/shell.css`): a 60px app bar on the ground colour with no bottom
  line. From left: the transparent wordmark, the program name (it truncates first when space runs
  out), the top navigation (rounded hover fill; the active item is bold with a 16×3px accent pill
  under it), then the split-folder button and the plain-text status (dot, title, detail; no border
  or fill, because it is not a control). At ≤1100px the navigation moves to a second row with
  equal widths. At ≤767px the order is brand, then status and split-folder, then navigation.
  `main#main-content` is the only scroll owner. The shell never uses `100vw`.
- **Page header**: `h1` (24px) plus one description line in `--ink-2`. No eyebrow, no rule.
  Page-level secondary actions sit at the header's right.
- **Validation screens** (v3.1, 2026-10-24; width v3.2): one column (`.validation-workbench`) that
  fills the centred content width so the reading order is the importance order at every width. Information is sorted
  into must-show, ambiguous and can-hide (the classification table lives in the 0.13.0 lane
  report and `Version_History.md`):
  1. **Outcome first after a run**: the `completion-summary` status (icon, word, one sentence),
     then the results panel (stat strip of 검증 완료 / 검증 실패 / 수동 제외, replacement notices,
     the first three excluded labels with reasons). Source breakdown counts and the label folder
     path sit in a `.disclosure` (native `<details>`).
  2. **Run panel** (`.run-column`): header `수정 범위와 준비 상태` + `현장 이력번호 정정`, the scope
     line with the listed label count, the one primary action with guidance, the determinate
     progress section while running, blocking alerts, and the data-source readiness in a
     disclosure that starts open only when the label folder is missing.
  3. Before the first run the empty `이번 작업 요약` placeholder follows the run panel.
  4. **완료 내역**: the latest run is visible; older runs are behind `이전 내역 N건`.
  StyleGallery: `patterns/stacking/stack.md`, `design-engineering/loading-and-feedback.md`,
  `design-engineering/native-interaction-contracts.md` (disclosure = native details/summary).
- **Ledgers**: `ol`/`ul` rows (`patterns/stacking/feed.md`, `patterns/split-sidebar/media-object.md`,
  `patterns/in-line-grouping/badge-list.md`); the list root is an inline-size container and the
  badge drops to a second row below 30rem. Failed files before modified files.
- **Settings**: a sticky left index (184px, Windows left-navigation style: rounded hover fill, the
  current section has a fill and a 3×16px accent pill) beside the content column of sections. Each
  section has an `h2`, a description and a white card of setting rows separated by lines (icon,
  title and description, control on the right); provider connection status inside a card is icon
  and text only. An empty, loading or unavailable section still shows its message inside the same
  card as a row, never as bare text beside the cards. A sub-group heading inside a card (for example
  `저장된 상품 연결`) uses the row title style (body size, ink, medium weight) with the line above
  it as the only separator. The current index entry follows scrolling: a section becomes current
  once its heading passes 96px below the top, and during the last screen of scrolling that line
  moves down to the bottom so short final sections are each reached. A sticky save bar at the
  bottom holds the one primary action and, after saving, a one-line status (check or error icon
  and text) beside it, never a separate box. At ≤1023px the index becomes a horizontal row of
  plain links.
- **Dialogs**: see §5.

## 5. Components and class contract

- **Panel / card** (`.panel`-like surfaces): white, 1px `--line`, radius 8px, no shadow. The card
  edge is the group's only grouping signal: the header row (`h2` 17px and header actions) is
  separated from the body by space, not a line, and nothing inside a card gets another box, tint
  well, left stripe or bordered cell. One level only, never panel inside panel.
- **Primary action** (`.primary-action`): 44px, accent fill, white text (black in dark), radius 4px,
  icon plus label, sized to its label (min 14rem) and leading-aligned; full width at ≤767px.
  - Hover uses `--action-hover`.
  - Loading keeps the ink fill and shows a spinner.
  - Success uses the `--ok` border and text on `--ok-tint`.
  - Error shows "다시 시도" in `--block` text with a 1.5px block border on white.
  - Disabled uses `--action-disabled` with adjacent guidance text.
- **Secondary button** (`.secondary-button`): 44px, white, Windows control stroke (darker bottom
  edge), ink text. A destructive confirmation uses a block-coloured border and text.
- **Text box** (`input`, `select`, history input): control stroke with a strong bottom edge; focus
  turns the bottom edge accent (Windows TextBox).
- **Status badge**: icon plus word, 12px semibold, tone colour on the text/icon only; no border or
  fill. Tones are ok, warn, block, info and neutral.
- **InfoBar** (feedback, notices, API note): tint background, radius 4px, icon, bold first line and
  body; no left stripe. Inline, never floating, never flashing. Inside a card that already shows
  the same status in the top InfoBar (replacement notices, all-excluded list) it drops the tint and
  keeps only the tone icon.
- **History numbers and dates**: `code`/data spans use tabular mono digits with no box. Selectable.
- **Stat strip** (counts): one row of label-over-number pairs separated by space. Numbers are 28px
  mono ink; tone shows only on the label icon (green check for verified, red X for failures).
- **Tables / ledgers**: rows at least 40px, a plain bold heading with one line under it, 1px line
  separators between rows, no outer box inside dialogs, and a status badge first.
- **Dialogs** (`dialog`): white, radius 8px, `--shadow-dialog` (the only shadow), scrim
  `--scrim`. The header has the title and close button, the body scrolls, and the footer is sticky
  with actions on the right and primary last. `.history-review-form` keeps rows
  `auto minmax(0, 1fr) auto`.
- **Focus**: 2px `--info` outline, 2px offset, white inner ring.

### Behavior contract (unchanged from v1/v2)

The validation screen keeps one primary action. Mode controls change its scope without creating a
second submit path. `바꿔야 할 이력번호` is one mixed-severity list: an expired item uses the
forbidden icon and label, while a maximum expiry within three calendar months uses the warning icon
and label. Exact day counts remain visible in every row. Loading and blocked guidance stays in the
validation command panel. After successful completion, `WorkSummary`, notices, and the
modified/failed file ledger appear together in the completed-results region. The connection-ready
position changes to the non-interactive `라벨 수정 완료` status, while the primary action changes to
`새 라벨 수정 시작`. Persistent completion history survives navigation, settings saves, new runs,
renderer reloads, and app restarts. An all-excluded run uses the forbidden treatment and
`수정된 라벨 없음`, never the green completion treatment. Replacement warnings remain visible in the
work summary with the affected product and exact remaining days.

An unsafe-label block uses the error inline alert and names the first affected relative path. It
states whether the protected content, layout/style, image, or file structure differs from the
internal template, then presents recovery guidance. It distinguishes employee working files from
immutable internal evidence.

Only `완료 내역 초기화` removes completion metadata after an explicit warning. `현장 이력번호 정정`
is a secondary action that submits one validation request without a second confirmation. The
entered number is a candidate; equal or overlapping latest periods block with an explanatory alert.
Persisted DB choices are labelled `DB 기준·정정 반영` in counts and `DB 기준·정정 번호` in details.

Every label attempts XLSX matching first. Multiple product identities open a
category/product/origin selection dialog. MeatWatch import and Mtrace domestic readiness are
separate surfaces and never mask each other. The Mtrace key is the 공공데이터포털 general
authentication key, masked as a password and never rendered or logged. The connection snapshot is
advisory and never disables the primary action by itself. Scope controls are locked for the full
validation request; settings navigation is locked while settings save. Bulk exclusions are
configured only in settings; the validation screen reports the count.

### Approved single-folder workflow

- Employees configure one active label folder and an optional XLSX.
- The active folder and filenames stay unchanged across bulk and individual runs. Excluded,
  unselected and failed labels remain unchanged.
- Internal templates, pre-change snapshots and recovery journals are application-managed data.
- Backups are listed by time and affected labels. Restore requires an explicit confirmation,
  describes its scope, preserves a pre-restore backup and does not mark old results verified.
- Product linking is optional when no exact XLSX product exists.
- Ordinary snapshot refreshes preserve API readiness. Each provider settles independently.
- Native dialogs, alerts and one primary button per screen. Restoring files must not receive
  initial dialog focus.

## 6. Motion

Color and background transitions only, 120–160ms, `cubic-bezier(0.23, 1, 0.32, 1)`. The spinner
and the validation progress fill (width transition, 160ms) are the only continuous motion. No entrance sequences, no transforms on layout. Reduced motion sets
durations to 0 and keeps the spinner static with its text.

## 7. Depth

Flat. Panels are separated by the ground colour and 1px lines. The dialog shadow is the only
elevation.

## 8. Accessibility, content, and accepted debt

- Target: WCAG 2.2 AA. All text pairs in §2 pass 4.5:1; control boundaries pass 3:1.
- Every control has a visible label; icon-only controls require an accessible name. Targets are
  at least 44px.
- Focus order follows the visual order. Route changes focus the main heading.
- Status uses icon, word, and explanation, never colour alone.
- Validation progress and completion use a persistent live region without stealing focus. The run
  progress is a native `<progress>` (0-100) named by its stage heading, with `aria-valuetext` giving
  the percent and the remaining label count; per-label updates are not announced one by one.
- Errors state the cause and exact recovery action in plain Korean (polite 해요체/합니다체 as in
  existing copy). No English UI kickers.
- A disabled primary action is paired with adjacent text explaining how to enable it.
- Escape closes dialogs; Enter/Space activate buttons; no hover-only behaviour.
- Forced-colours mode preserves the active tab, selection, focus and status boundaries. High
  contrast, reduced motion, keyboard-only input, 200% zoom and long Korean strings are
  verification cases.

Accepted implementation debt:

1. A Windows package and Label Artist-II Excel-link round trip cannot be verified on the current
   macOS host.
2. File-association interception is not part of the first safe release.

## Architecture decision

Use Electron, React, and Vite in `apps/desktop/`. The renderer is sandboxed and receives a narrow
typed preload API only; file dialogs, settings persistence and validation run in the Electron main
process. CSS layers, in import order: `tokens.css`, `base.css`, `primitives.css`, `shell.css`,
`validation.css`, `settings.css`, `dialogs.css`, `showcase.css`. Tests that inspect CSS load them
through `tests/renderer-styles.ts`.
