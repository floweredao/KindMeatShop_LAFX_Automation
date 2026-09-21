import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { _electron as electron, type Page } from "@playwright/test"
import { scanLabelFolder } from "../../../src/label-inventory.ts"
import type { DesktopSnapshot } from "../electron/contracts.ts"
import { classifyByteAudit } from "../electron/provenance-validation-observations.ts"
import { assertQa, hashTree } from "./provenance-workflow-support.ts"

export async function createManagedQaFixture() {
  const sourceRoot = path.resolve("sources")
  const originals = await hashTree(sourceRoot)
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "kindmeat-managed-qa-")))
  const labelFolder = path.join(root, "매장 라벨")
  const inventoryWorkbook = path.join(root, "이력번호 관리대장.xlsx")
  await cp(path.join(sourceRoot, "이력번호(라벨지)"), labelFolder, { recursive: true })
  await cp(path.join(sourceRoot, "이력번호 관리대장.xlsx"), inventoryWorkbook)
  const scan = await scanLabelFolder(labelFolder)
  assertQa(scan.ok, "Real copied label inventory must scan")
  const imported = scan.labels.find((label) =>
    /소고기\/LA갈비\s*1kg\.lafx$/u.test(label.relativePath.normalize("NFC")),
  )
  const domestic = scan.labels.find((label) =>
    /냉장\/등심살\(돈까스\)\s*500g\.lafx$/u.test(label.relativePath.normalize("NFC")),
  )
  assertQa(imported !== undefined && domestic !== undefined, "Required actual labels missing")
  const configPath = path.join(root, "pickers.json")
  const profile = path.join(root, "profile")
  const fixture = {
    configPath,
    domestic,
    imported,
    inventoryWorkbook,
    labelFolder,
    labels: scan.labels,
    originals,
    profile,
    root,
    sourceRoot,
  }
  await selectManagedQaPaths(fixture, imported.absolutePath, [])
  return fixture
}

export type ManagedQaFixture = Awaited<ReturnType<typeof createManagedQaFixture>>

export async function selectManagedQaPaths(
  fixture: {
    readonly configPath: string
    readonly inventoryWorkbook: string
    readonly labelFolder: string
  },
  individualLabelPath: string,
  excludedPaths: readonly string[],
): Promise<void> {
  await writeFile(
    fixture.configPath,
    JSON.stringify({
      individualLabelPath,
      excludedPaths,
      inventoryWorkbook: fixture.inventoryWorkbook,
      labelFolder: fixture.labelFolder,
    }),
  )
}

export async function launchManagedQa(fixture: ManagedQaFixture) {
  const app = await electron.launch({
    args: [".", `--user-data-dir=${fixture.profile}`],
    cwd: process.cwd(),
    env: {
      ...process.env,
      KINDMEAT_DESKTOP_QA_BRIDGE: path.resolve(".omo/qa/managed-workflow-bridge.mjs"),
      KINDMEAT_DESKTOP_QA_CONFIG: fixture.configPath,
    },
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(30_000)
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.getByRole("heading", { name: "전체 라벨 수정", exact: true }).waitFor()
  return { app, page }
}

export async function managedQaSnapshot(page: Page): Promise<DesktopSnapshot> {
  return page.evaluate<DesktopSnapshot>("window.kindMeatDesktop.getSnapshot()")
}

export async function configureManagedQa(page: Page): Promise<void> {
  await page.getByRole("button", { name: "설정", exact: true }).click()
  await page.getByRole("button", { name: "이력번호 XLSX 선택" }).click()
  await page.getByRole("button", { name: "라벨 폴더 선택" }).click()
  await page
    .getByLabel("MeatWatch 시스템 ID")
    .fill((await readFile(".omo/meatwatch-system-id.txt", "utf8")).trim())
  await page
    .getByLabel("Mtrace OpenAPI 인증키")
    .fill((await readFile(".omo/mtrace-service-key.txt", "utf8")).trim())
  await page.getByRole("button", { name: "설정 저장", exact: true }).click()
  await page
    .locator('.connection-banner[data-source="meatwatch_import"][data-mode="connected"]')
    .waitFor({ timeout: 60_000 })
  await page
    .locator('.connection-banner[data-source="mtrace_domestic"][data-mode="connected"]')
    .waitFor({ timeout: 60_000 })
}

export async function captureManagedQa(page: Page, directory: string, name: string) {
  await mkdir(directory, { recursive: true })
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 })
    for (const position of ["top", "bottom"] as const) {
      await page.locator("#main-content").evaluate((element, edge) => {
        element.scrollTop = edge === "top" ? 0 : element.scrollHeight
      }, position)
      await page.screenshot({ path: path.join(directory, `${name}-${width}-${position}.png`) })
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

export async function verifyManagedQaBytes(fixture: ManagedQaFixture): Promise<void> {
  for (const label of fixture.labels) {
    const originalPath = path.join(
      fixture.sourceRoot,
      "이력번호(라벨지)",
      ...label.relativePath.split("/"),
    )
    const verdict = classifyByteAudit(
      await readFile(originalPath),
      await readFile(label.absolutePath),
    )
    assertQa(verdict !== "unsafe", `Protected bytes changed: ${label.relativePath}`)
  }
  assertQa(
    JSON.stringify(Object.entries(await hashTree(fixture.sourceRoot)).sort()) ===
      JSON.stringify(Object.entries(fixture.originals).sort()),
    "Actual store originals changed",
  )
}

export async function cleanupManagedQa(fixture: ManagedQaFixture): Promise<void> {
  await verifyManagedQaBytes(fixture)
  await rm(fixture.root, { recursive: true, force: true })
}
