# KindMeatShop LAFX Automation

English | [한국어](README-ko.md)

A Windows desktop app for Kind Meat Shop (친절정육점) that reconciles BIXOLON Label Artist-II
labels (`.lafx`) with the livestock history-number ledger (`.xlsx`) and, after an automatic
backup, **updates the label files in the same folder**.
It checks every history number against the official MeatWatch and Mtrace APIs and changes only
the history number, processing date and expiry date, so staff no longer open and fix labels one
by one, and no unverified value reaches a label.

> The app overwrites the files in the selected label folder. When you first adopt it, try it on a
> copy of the store data.

## Screens

These are the 0.13.1 screens; the app follows the Windows light or dark mode. The app UI is in
Korean. The screenshots use sample labels and sample history numbers, not real store data.

When a run finishes, the result, the history numbers to replace, and the processing counts appear
at the top of the screen. Settings are reached from the list on the left (file locations, app
startup, history lookup, XLSX product links, new label/design registration, automatic backup,
excluded files).

### Light mode

![Full label edit screen after a run, light mode](docs/images/readme/label-edit-light.png)

![Settings screen, light mode](docs/images/readme/settings-light.png)

### Dark mode

![Full label edit screen after a run, dark mode](docs/images/readme/label-edit-dark.png)

![Settings screen, dark mode](docs/images/readme/settings-dark.png)

## Main features

- Finds the `품목` (item), `상품명` (product name), `원산지` (origin) and `이력번호` (history
  number) headers by meaning, so the ledger is read even when rows and columns move.
- Matches labels to the XLSX by cut name, ignoring the processing method and weight in the file
  name.
- Supports `전체 라벨 수정` (full label edit) and `개별 라벨 수정` (single label edit).
- For a full edit, you can pick files from the label folder to leave out of this run.
- Every label looks up its product in the current XLSX first. The XLSX number for the same
  label and product, the number on the label, the number last adopted in the DB, and any
  in-app correction are all checked against the official APIs. A number is adopted automatically
  only when its slaughter start date is later than the slaughter end date of every other
  candidate. When product candidates split across items or origins, the user picks the exact
  product first.
- When the XLSX has no row for a product, the app does not force an XLSX link; it verifies the
  existing label and the stored history candidates instead. To link the same product under a
  different name, use `엑셀 상품 연결` (XLSX product links) in settings.
- Labels keep their folder and file name. Files that were not selected or were excluded stay
  as they are, and a file that failed to update is never reported as verified in this run.
- Labels and their history, product links and exclusion settings are backed up automatically
  into the app's own data area. In settings you can restore everything or a single label, and
  the current state is backed up before a restore.
- The adopted number and slaughter period are stored in the DB per file, only after the output
  actually succeeded. Re-reading an old XLSX or an original number, or editing a different label
  on its own, never moves a label back to an older number. Comparisons use the stored baseline
  after a restart too.
- When the latest candidate cannot be decided — equal slaughter dates or overlapping slaughter
  periods — the app does not choose and stops the run. This rule assumes the store uses the
  oldest stock first and keeps only the candidates in current use in the XLSX and labels.
- Imported numbers are verified only through MeatWatch, domestic and lot numbers only through
  the official Mtrace OpenAPI, and a failed lookup is never retried against the other API.
- Domestic Mtrace lookups use the general authentication key issued after applying for the
  `축산물품질평가원_축산물통합이력정보` OpenAPI on data.go.kr (공공데이터포털). An individual
  animal is looked up for slaughter data; a lot number is expanded and every member history
  number is looked up again. The latest-candidate comparison uses the period from the earliest
  to the latest date, and the expiry calculation keeps using the earliest slaughter date.
- Every updated label gets the run date as its processing date, and the expiry date is computed
  from the shelf life printed in the label.
  - Day-based shelf life counts the run date as day one; month-based shelf life adds calendar
    months
  - The earlier of the printed shelf life and `slaughter date + 2 years - 7 days` is used
  - If the run date is earlier than the slaughter date, that file is not updated
- Only `이력번호` (history number), `가공 년·월·일` (processing date) and `소비기한` (expiry),
  each located unambiguously, are changed.
- Dates are written as `YYYY.MM.DD`.
- While running, a progress bar shows the current stage and how many labels remain. When it
  finishes, the result, the history numbers to replace, and the labels that could not be
  updated with their reasons appear at the top; per-file details are under `상세 보기`
  (details).
- A label is updated whenever its date and history-number boxes can be found, even after
  staff moved boxes, changed fonts or edited other text. Labels added after the first
  registration are registered and updated on the next run.
- Follows the Windows light and dark modes and the high-contrast (increase contrast) setting.

## Decision rules

The rules are applied in this order.

| State | Condition | Screen and label handling |
| --- | --- | --- |
| Past due | The maximum expiry is before the run date | Red warning icon and `N일 지남` (N days past); the file is excluded when no safe future expiry can be produced |
| Replace soon | The maximum expiry is within 3 months of the run date and has not passed | Warning icon and `N일 남음` (N days left); `0일 남음` on the day itself |
| Normal | The maximum expiry is more than 3 months after the run date | Backed up and updated with no replacement notice |

The maximum expiry is 2 years after the slaughter start date. A replacement warning is shown when
it is within 3 months. Even when the XLSX has no matching item or the selected row has no history
number, the label's and the DB's candidates are verified through the API and compared, and the
history number and dates are written together. When a particular number is not registered only
that file is excluded; when a required API cannot be reached at all, the whole run stops.

The whole run stops, so that no wrong output is produced, when:

- the product or the latest history candidate could not be decided and the required choice was
  not made
- the XLSX or an original label changed during verification
- the working folder overlaps the internal baseline or backup location, or an unsafe link or
  junction is present
- a previous file replacement or recovery did not finish, or a file matches neither the recorded
  before nor after state
- the MeatWatch or Mtrace connection or lookup result needed for the run cannot be trusted
- the latest candidate among different history numbers cannot be decided by slaughter date or
  period

## Safety design

- The first baseline labels are kept separately inside the app; only the labels in the folder
  staff use are overwritten.
- The real store `sources/` are never modified during development or verification; tests run on
  copies only.
- Size and SHA-256 of the labels and the XLSX are checked again right before replacement.
- Label bytes outside the three allowed text areas are preserved.
- Files are replaced one by one after the pre-change backup and the replacement file are
  verified. A file is never deleted or emptied first and then rewritten.
- An interruption between file replacement and DB confirmation is recorded, and after a restart
  only the known before or after states are restored. Files changed again from outside or damaged
  recovery data are never overwritten or deleted at will.
- Backups keep the 30 most recent completed runs, and unresolved interruption records are never
  cleaned up automatically. Restoring one label does not roll back other labels' files or
  records.
- Backups and internal baselines are kept apart from the working folder and the install
  location.
- Input size and decompression limits keep a damaged or over-compressed XLSX from exhausting
  memory.
- The depth, entry count, file count, per-file size and total size of the label folder, and the
  total size of prepared output, are limited, and the run stops if an original's identity changes
  while its file handle is read.
- Setting paths can only be saved from values chosen in the Electron main-process file dialog,
  and the packaged renderer cannot open external HTTP or WebSocket connections.
- Real store XLSX and LAFX files, MeatWatch system IDs, data.go.kr general authentication keys,
  EXEs and release ZIPs are never added to Git.

`.lafx` is a vendor binary format with no public write specification. This project edits only
verified text positions and does not replace Label Artist-II as a whole.

## How staff run it

### Portable version

1. Download `KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Portable.zip` from the GitHub
   release and extract it into a new folder.
2. Run `친절정육점 라벨 관리 프로그램.exe` in that folder.
3. In settings, choose the one label folder the store uses. There is no separate output or
   archive folder to choose.
4. If you keep a ledger, choose the history-number XLSX, then set the MeatWatch system ID for
   imported numbers and the Mtrace OpenAPI key for domestic and lot numbers. The domestic key is
   the general authentication key issued after applying for the
   `축산물품질평가원_축산물통합이력정보` OpenAPI on data.go.kr. The API-KEY issued on the Mtrace
   site's `오픈서비스 인증키 받기` screen does not work.
5. Under `예외 파일 선택` (choose excluded files) in settings, pick the labels to leave out of
   this run, then go to `전체 라벨 수정` and press `라벨 검증 및 수정` (verify and update
   labels). The list and the edit scope cannot change while a run is in progress.
6. Check the result at the top of the screen and `이번 작업 요약` (this run's summary: history
   numbers to replace, labels that could not be updated), then reopen the files in the same
   label folder in Label Artist-II to confirm. Files that could not be updated still hold their
   previous content and are not treated as verified in this run.
7. To roll back, choose a point in time and a full or single-label restore under `자동 백업`
   (automatic backup) in settings. Verify restored files against the current XLSX and the APIs
   before using them.

Close any label being edited in Label Artist-II before a run, and reopen it afterwards. Saving
the old content of an editor window that was already open can overwrite the newly verified file.
The app's internal backup is for recovering from mistakes on the same PC; it does not replace a
separate device backup against disk failure.

### Installer version

1. Download `KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Installer.zip` from the GitHub
   release and extract it.
2. Run the EXE whose name contains `Setup` to install.
3. Start the app from the desktop or the Start menu and follow the same steps as above.

### Updating to a new version

The app has no automatic update. For the installer version, run the Setup EXE from the new
Installer ZIP again; for the portable version, replace the folder with the extracted new
Portable ZIP. Settings and history records stay in the app data and carry over.

Viewing and printing labels requires BIXOLON Label Artist-II for Windows. If Windows warns that
it cannot verify the publisher, do not bypass it blindly; first check the file name and the hash
in the release's `SHA256SUMS.txt`.

## Development environment

- Bun 1.3 or later
- Windows x64 as the distribution target
- An approved MeatWatch open-service system ID
- A general authentication key for the livestock history OpenAPI issued by data.go.kr
- A build environment Electron Builder can use when producing the Windows installer

Install dependencies.

```bash
bun install --frozen-lockfile
```

Run the Electron app for development.

```bash
bun run dev:desktop
```

Run a production build locally.

```bash
bun run desktop
```

Run all checks and tests at once.

```bash
bun run check
```

Check the lockfile for known dependency vulnerabilities.

```bash
bun run audit
```

Build the Windows x64 NSIS installer.

```bash
bun run package:windows
```

Build output goes to `release/`, which Git ignores.
GitHub releases are published manually, not by an automatic workflow. When the Windows safety
workflow on `main` succeeds, download that run's `windows-x64` artifact, verify both ZIPs and the
checksums, then publish the three assets with a version tag and `gh release create`. Pushing a
tag alone does not create a release. The detailed procedure is in
[`docs/WINDOWS_RELEASE_VERIFICATION.md`](docs/WINDOWS_RELEASE_VERIFICATION.md).

## Main commands

| Command | Purpose |
| --- | --- |
| `bun test` | Core TypeScript tests |
| `bun run test:desktop` | Electron and React tests |
| `bun run typecheck` | Core TypeScript type check |
| `bun run typecheck:desktop` | Electron and React type check |
| `bun run lint` | Biome static checks |
| `bun run build:desktop` | Build the Electron renderer and main/preload |
| `bun run qa:meatwatch:official` | Check the MeatWatch contract against the official public sample |
| `bun run qa:mtrace:official` | Check the domestic history lookup with the data.go.kr `MTRACE_SERVICE_KEY` in the current shell |

## Project structure

```text
apps/desktop/       Windows Electron UI and desktop adapters
src/                XLSX, MeatWatch, expiry rules, LAFX copy and verification engine
tests/              Core regression tests
docs/               External service contracts and technical documents
```

The MeatWatch connection contract and official references are in
[`docs/MEATWATCH_API.md`](docs/MEATWATCH_API.md); the change history is in
[`Version_History.md`](Version_History.md).

## Data and distribution notes

- Real store labels and history-number ledgers are never committed.
- MeatWatch system IDs and data.go.kr general authentication keys are never written into source,
  commit messages, issues or logs.
- Before using output in the store, check the history number, processing date, expiry and print
  layout in Label Artist-II.
- Opening and printing in Windows Label Artist-II is a separate store acceptance step.

## License

This is a private internal project with no open-source license. Review the license and the
vendor format's terms of use before any public release or redistribution.
