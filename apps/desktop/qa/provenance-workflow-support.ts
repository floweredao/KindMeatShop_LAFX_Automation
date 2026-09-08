import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { ElectronApplication, Page } from "@playwright/test"
import { _electron as electron } from "@playwright/test"
import ExcelJS from "exceljs"
import { makeEditableLafxWithProductTextFixture } from "../../../tests/lafx-test-fixture.ts"
import { createAppStateStore } from "../electron/app-state-store.ts"
import type { DesktopCompletedValidationResult } from "../electron/contracts.ts"

export type QaConfig = {
  readonly actionLogFile: string
  readonly archiveDirectory: string
  readonly gatewayMode: "ready" | "unavailable"
  readonly gatewayReleaseFile: string | null
  readonly individualLabelPath: string
  readonly inventoryWorkbook: string
  readonly labelFolder: string
  readonly ledgerPath: string
  readonly manufacturingDate: string
  readonly outputDirectory: string
  readonly sessionId: string
  readonly slaughterPeriods?: Readonly<
    Record<string, { readonly endDate: string | null; readonly startDate: string }>
  >
  readonly slaughterStartDate: string
  readonly stateFile: string
}

export type QaFixture = {
  readonly archiveDirectory: string
  readonly inventoryWorkbook: string
  readonly labelFolder: string
  readonly ledgerPath: string
  readonly outputDirectory: string
  readonly root: string
  readonly stateFile: string
  readonly userDataDirectory: string
}

type FixtureOptions = {
  readonly embeddedHistory: string
  readonly labels: readonly string[]
  readonly productText: string
  readonly xlsxHistory: string
}

type LaunchOptions = {
  readonly bridgePath: string
  readonly configPath: string
  readonly userDataDirectory: string
}

export function assertQa(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

export async function createQaFixture(options: FixtureOptions): Promise<QaFixture> {
  const root = await mkdtemp(path.join(tmpdir(), "kindmeat-g004-fixture-"))
  const userDataDirectory = await mkdtemp(path.join(tmpdir(), "kindmeat-g004-userdata-"))
  const labelFolder = path.join(root, "라벨 원본")
  const outputDirectory = path.join(root, "매우 긴 출력 경로 이름과 한글 공백 확인", "출력")
  const archiveDirectory = path.join(root, "보관")
  const inventoryWorkbook = path.join(root, "현장 이력번호 원장.xlsx")
  await Promise.all([
    mkdir(labelFolder, { recursive: true }),
    mkdir(outputDirectory, { recursive: true }),
    mkdir(archiveDirectory, { recursive: true }),
  ])
  for (const relativePath of options.labels) {
    const target = path.join(labelFolder, ...relativePath.split("/"))
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(
      target,
      makeEditableLafxWithProductTextFixture(options.productText, options.embeddedHistory),
    )
  }
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet("이력번호")
  sheet.addRow(["품목", "상품명", "원산지", "이력번호"])
  sheet.addRow(["수입 돼지고기", "수입삼겹살", "독일", options.xlsxHistory])
  await workbook.xlsx.writeFile(inventoryWorkbook)
  return {
    archiveDirectory,
    inventoryWorkbook,
    labelFolder,
    ledgerPath: path.join(userDataDirectory, "label-provenance.sqlite3"),
    outputDirectory,
    root,
    stateFile: path.join(userDataDirectory, "qa-app-state.json"),
    userDataDirectory,
  }
}

export async function createCurrentRoot(
  fixture: QaFixture,
  options: FixtureOptions,
): Promise<string> {
  const currentRoot = path.join(fixture.root, "외부 프로그램 현재 라벨")
  for (const relativePath of options.labels) {
    const target = path.join(currentRoot, ...relativePath.split("/"))
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(
      target,
      makeEditableLafxWithProductTextFixture(options.productText, options.xlsxHistory),
    )
  }
  return currentRoot
}

export async function seedCurrentRoot(stateFile: string, currentRoot: string): Promise<void> {
  const result: DesktopCompletedValidationResult = {
    archivedCount: 0,
    editedCount: 0,
    failedFiles: [],
    historySources: [],
    kind: "completed",
    modifiedFiles: [],
    outputPath: currentRoot,
    replacementList: [],
  }
  await createAppStateStore(stateFile).appendCompletion({
    archivedPath: null,
    completedAt: "2026-08-30T00:00:00.000Z",
    id: "00000000-0000-4000-8000-000000000001",
    mode: "bulk",
    result,
  })
}

export async function writeQaConfig(configPath: string, config: QaConfig): Promise<void> {
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8")
}

export async function launchQa(options: LaunchOptions): Promise<{
  readonly app: ElectronApplication
  readonly page: Page
}> {
  const desktopApp = await electron.launch({
    args: [".", `--user-data-dir=${options.userDataDirectory}`],
    cwd: process.cwd(),
    env: {
      ...process.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: "true",
      KINDMEAT_DESKTOP_QA_BRIDGE: options.bridgePath,
      KINDMEAT_DESKTOP_QA_CONFIG: options.configPath,
    },
  })
  const page = await desktopApp.firstWindow()
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.getByRole("heading", { level: 1, name: "전체 라벨 수정" }).waitFor()
  return { app: desktopApp, page }
}

export async function replaceUtf16(pathname: string, before: string, after: string): Promise<void> {
  assertQa(before.length === after.length, "Fixture replacement must preserve UTF-16 length")
  const bytes = await readFile(pathname)
  const needle = Buffer.from(before, "utf16le")
  const replacement = Buffer.from(after, "utf16le")
  const offset = bytes.indexOf(needle)
  assertQa(offset >= 0, `Fixture value was not found: ${before}`)
  assertQa(
    bytes.indexOf(needle, offset + needle.byteLength) < 0,
    `Fixture value repeated: ${before}`,
  )
  replacement.copy(bytes, offset)
  await writeFile(pathname, bytes)
}

export async function hashTree(root: string): Promise<Readonly<Record<string, string>>> {
  const hashes: Record<string, string> = {}
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolutePath = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        await visit(absolutePath)
      } else if (entry.isFile()) {
        const relativePath = path.relative(root, absolutePath).split(path.sep).join("/")
        hashes[relativePath] = createHash("sha256")
          .update(await readFile(absolutePath))
          .digest("hex")
      }
    }
  }
  await visit(root)
  return hashes
}

export async function cleanupFixture(fixture: QaFixture): Promise<void> {
  await Promise.all([
    rm(fixture.root, { force: true, recursive: true }),
    rm(fixture.userDataDirectory, { force: true, recursive: true }),
  ])
}

export async function exists(pathname: string): Promise<boolean> {
  try {
    await stat(pathname)
    return true
  } catch {
    return false
  }
}

export async function canonical(pathname: string): Promise<string> {
  return await realpath(pathname)
}
