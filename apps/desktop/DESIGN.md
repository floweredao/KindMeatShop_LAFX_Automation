# KindMeat Label Safety Desktop Design

## 0. Research log

### Product and users

- Primary job: a shop employee chooses the whole active label folder or one label inside it,
  then validates and updates the same files after a verified internal backup.
- Primary persona: a busy employee with low confidence in file tools who needs one obvious action and plain Korean recovery guidance.
- Stress persona: an experienced operator working quickly with keyboard-only input, 200% zoom, or reduced motion.
- Safety rule: forbidden and warning meaning must never rely on color alone. Every state uses an icon, label, and explanatory sentence.

### Embedded direction shortlist

- Minimalist: selected for low cognitive load, a single dominant action, and restrained surface depth.
- Linear: selected as the structural reference for precise navigation, compact status language, and predictable interaction states.
- Sentry: retained as an alert and empty-state reference.
- Airtable: rejected as the primary direction because a spreadsheet-like density would make the safety decision harder to scan.

The selected direction is a white Windows operational console with warm brand accents, not a dark developer tool.
The supplied 친절정육점 BI establishes the official orange `#FE5000` and the complete
`친절정육점 / kindness butcher shop / smile curve` wordmark as the restrained brand reference.
Windows conventions and Korean legibility remain the interaction baseline.

### UI/UX database result

The design-system query recommended a single-CTA minimal pattern, alert red, safety blue, and explicit hidden-safety-info avoidance. Its vibrant block style and Fira font pairing were rejected because they are too playful and do not reliably cover Korean. The retained findings are semantic colors, one primary action, 44px controls, visible focus, and reduced motion.

### beUI component consultation

The async Button source was reviewed. Retained behavior: `idle → loading → success/error`, `aria-busy`, disabling during work, a stable polite status region, focus-preserving inert completion, press feedback, and reduced-motion fallbacks. Rejected behavior: magnetic motion, long ripples, per-letter blur cascades, and aggressive scaling because this is a safety tool.

### Lazyweb shipped-product research

Three desktop searches were run and five screens were opened:

1. Sentry alerts: strong breadcrumb/title hierarchy and a useful explicit empty state.
2. Shopify dashboard: clear “things to do next” language and restrained action hierarchy.
3. Hent inventory: direct category-to-item scanning, but the density and commerce controls were rejected.
4. Zoho files: simple file-navigation grammar and large calm empty canvas.
5. Regology compliance: strong compliance tone, but the marketing hero and saturated purple were rejected.

Screens are research-only and remain under ignored `.omo/evidence/kindmeat/design-research/lazyweb/`. They are not shipped, traced, or copied.

### Imagen concept drafts

- Concept A: left navigation, vertical safety rail, two open notice lists, and a bottom source-readiness strip.
- Concept B: top navigation, numbered readiness ledger, and side-by-side notice tables.
- Selected: Concept A. It keeps warnings and source readiness visible without increasing table density. Concept B contributes only the explicit readiness sequence.

Generated concepts are reference images only. The implementation uses real components, tokens, and responsive behavior rather than image placement.

## 1. Atmosphere and signature

Atmosphere: **calm safety console**. The screen should feel like a dependable Windows utility used before physical label printing.

Signature: the official `#FE5000` **친절정육점 wordmark and smile curve** appears unchanged
inside one white square field in the stable navigation rail. The active navigation indicator
repeats the accent as one thin vertical line; production content does not add a second decorative
safety rail.

The square renders at `72×72px`, keeping the BI artwork itself above its documented
`58×16px` minimum while preserving the required 10%-of-logo-width clear space.

Anti-references:

- dark developer dashboards;
- glassmorphism and glow;
- playful food imagery;
- gradients and layered transparency;
- chart-heavy admin templates;
- cards nested inside larger cards;
- emoji or color-only warnings.

## 2. Token system

| Role | Current | Usage |
|---|---|---|
| `canvas` | `#FFFFFF` | App background |
| `surface` | `#FFFFFF` | Primary surfaces |
| `surface-muted` | `#F1E5D6` | Readiness rows, hover |
| `text` | `#2B211B` | Primary copy |
| `text-muted` | `#6D5D52` | Supporting copy and strong control boundaries |
| `border` | `#DDCBBB` | Decorative hairlines |
| `primary` | `#C23A00` | AA-safe action text and selected nav; logo keeps official `#FE5000` |
| `primary-hover` | `#A93200` | Hover |
| `primary-soft` | `#FFEADF` | Selected scope background |
| `forbidden` | `#B4232C` | Expired status |
| `forbidden-soft` | `#FCEBED` | Expired background |
| `warning` | `#9A5A00` | Near-expiry status |
| `warning-soft` | `#FFF0D5` | Warning background |
| `success` | `#23704A` | Ready/completed status |
| `focus` | `#7A2D00` | 3px keyboard ring |
| `scrim` | `rgba(43,33,27,.56)` | Modal isolation |

The product is light-only. Runtime query parameters and operating-system theme do not switch tokens.
Components consume semantic variables only; raw colors stay in the token layer.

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
- Use the existing settings panels, native dialogs, alerts and button hierarchy; no new visual
  theme or decorative motion. Restoring files must not receive initial dialog focus.

## 3. Typography

- Interface: `"Segoe UI Variable", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif`.
- History numbers and hashes: `"Cascadia Mono", "Consolas", monospace`.
- Display: 36/44, weight 650.
- Page title: 28/36, weight 650.
- Section title: 20/28, weight 650.
- Body: 16/24, weight 400.
- Compact body: 14/20, weight 400.
- Label: 13/20, weight 600.

Korean body text never drops below 14px. Long part names and messages wrap; history numbers remain selectable and use tabular figures.

## 4. Spacing, layout, and scroll

- Base unit: 4px.
- Scale: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64.
- Radius: 4px controls, 8px surfaces, 999px status dots only.
- Minimum interactive size: 44×44px.
- Narrow: 375px; mid: 768px; desktop: 1280px.
- Desktop: 224px navigation rail, 32px content gutter, maximum readable content width 1280px.
- Mid: 192px icon-and-label navigation rail; notice sections stack.
- Narrow: the native window can resize to 375px; top navigation plus its text status row replaces the rail, and all content regions become one column.
- The app owns one vertical scroll region: `main`. Navigation and title bar do not create nested scroll areas.
- Explicit user-requested exception: the settings-screen selected-exclusion list owns a clearly
  bounded `320px` maximum-height scroll region with `overflow-y: auto`. This prevents many selected
  exclusions from pushing the remaining settings out of reach.
- Completed validation results appear above the workbench after the run. The visible summary stays
  in the main scroll region; long file ledgers open in a bounded details dialog.
- History correction and review use native modal dialogs. Their headers and footers stay fixed while
  the explicitly named dialog body owns overflow; the review body shows every pending file in one
  bounded batch before the operator submits.
- At 200% zoom, content stacks without horizontal scrolling and primary controls remain reachable.

## 5. Component primitives

Build and verify these in `/showcase` before product composition:

| Primitive | Required states |
|---|---|
| `AppShell` | desktop, mid, narrow, long-content |
| `NavRail` | default, hover, focus, active, unavailable destination |
| `StatusBadge` | ready, blocked, forbidden, warning, neutral |
| `PrimaryActionButton` | idle, hover, focus, pressed, disabled, loading, success, error |
| `ReadinessStep` | selected, ready, required, invalid |
| `FileSettingField` | empty, selected, changed, unreadable, focus |
| `ConnectionBanner` | connected, unchecked, unconfigured, approval pending, contract unverified, checking |
| `NoticeList` | populated, empty, loading |
| `NoticeRow` | expired, warning, long Korean copy, keyboard focus |
| `ValidationModeTabs` | bulk selected, individual selected, keyboard focus |
| `IndividualLabelPicker` | empty, selected, required, keyboard focus |
| `ExclusionLabelList` | loading, unavailable, empty, included, excluded, keyboard focus |
| `FileResultList` | modified, failed, empty, long nested paths |
| `WorkSummary` | completed, long output path |
| `StartupSetting` | unchecked, checked, keyboard focus |
| `LabelBackupSettings` | loading, empty, available, confirm, restoring, restored, blocked, stale list |
| `InlineAlert` | info, warning, error, success |
| `ProgressSteps` | pending, current, complete, failed |
| `Dialog` | confirm, destructive warning, escape/close |
| `HistoryCorrectionDialog` | empty label, empty number, individual preselection, scanner Enter, pending, Escape focus restoration |
| `HistoryReviewDialog` | XLSX recommended default, current fallback, unavailable disabled choice, pending batch, refreshed-source alert, bounded scroll |
| `Toast` | success, error; polite live announcement |

The product screen composes only documented primitives. Icons use one Lucide stroke family at 20px or 24px.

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

- `motion-fast`: 120ms, press and hover feedback.
- `motion-state`: 180ms, state crossfade.
- `motion-panel`: 240ms, dialog entrance.
- Easing: `cubic-bezier(0.16, 1, 0.3, 1)`.
- Press: opacity and at most `scale(.98)`; no layout movement.
- Loading: spinner plus stable button width and `aria-busy`.
- Success/error: icon and label crossfade, then stable final state; completion is announced by a persistent polite status region without dropping focus.
- Reduced motion: duration 0–80ms, opacity only, no spin beyond a static progress glyph.

Motion explains a state change. There is no decorative entrance choreography.

## 7. Depth

- Primary separation uses tonal shifts and 1px borders.
- The app shell and operational controls use no decorative shadow, glow, or glass effect.
- Controls do not stack shadows.
- Modal depth uses the scrim plus a single shadow.
- The notice lists remain open rows, not cards inside cards.
- Settings panels are structural groups without outer card chrome; interactive fields retain their own boundaries.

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
