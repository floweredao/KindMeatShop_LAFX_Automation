import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { _electron as electron, type Page } from "@playwright/test"

const evidenceDirectory = path.resolve(process.argv[2] ?? ".omo/evidence/ui-screens")
await mkdir(evidenceDirectory, { recursive: true })
const profile = await mkdtemp(path.join(tmpdir(), "kindmeat-ui-screens-"))
const app = await electron.launch({
  args: [".", `--user-data-dir=${profile}`],
  cwd: process.cwd(),
  env: {
    ...process.env,
    KINDMEAT_DESKTOP_QA_BRIDGE: path.resolve(".omo/qa/ui-screens-bridge.mjs"),
  },
})

async function capture(page: Page, name: string) {
  await page.screenshot({ path: path.join(evidenceDirectory, `${name}.png`) })
}

try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(30_000)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.getByRole("heading", { name: "전체 라벨 수정", exact: true }).waitFor()

  const labels = page.getByRole("region", { name: "라벨 목록" })
  await labels.getByRole("region", { name: "예외 라벨" }).waitFor()
  await labels.getByRole("heading", { name: "라벨 목록" }).evaluate((element) => {
    element.scrollIntoView({ block: "start" })
  })
  for (const name of ["예외 라벨", "쓰는 라벨"]) {
    const toggle = labels.getByRole("button", { name: new RegExp(`^${name}`, "u") })
    if ((await toggle.getAttribute("aria-expanded")) !== "false")
      throw new Error(`${name} does not start collapsed`)
  }
  await capture(page, "s3-label-groups-collapsed")
  for (const name of ["예외 라벨", "쓰는 라벨"]) {
    await labels.getByRole("button", { name: new RegExp(`^${name}`, "u") }).click()
  }
  await labels.getByRole("region", { name: "쓰는 라벨" }).getByRole("list").waitFor()
  await capture(page, "s3-exception-labels")

  await page.locator("#main-content").evaluate((element) => {
    element.scrollTop = 0
  })
  await page.getByRole("button", { name: "라벨 검증 및 수정" }).click()
  const pick = page.getByRole("dialog", { name: "이 라벨은 어떤 상품인가요?" })
  await pick.waitFor()
  await pick.getByRole("radio", { name: /미국산/u }).check()
  await capture(page, "s5-product-pick")
  await pick.getByRole("button", { name: "연결하고 계속" }).click()
  await page.getByText(/2 \/ 2/u).waitFor()
  await page.getByRole("button", { name: "이 라벨 건너뛰기" }).click()

  await page.getByRole("list", { name: "처리 결과 수" }).waitFor()
  await page.getByRole("heading", { name: "이번 작업 결과" }).evaluate((element) => {
    element.scrollIntoView({ block: "start" })
  })
  await capture(page, "s1-result-summary")

  await page.getByRole("button", { name: "새 이력번호 넣기 라벨 보기" }).click()
  const ledger = page.getByRole("dialog", { name: "전체 내역" })
  await ledger.waitFor()
  const groupTab = ledger.getByRole("button", { name: /^새 이력번호 넣기 \d+$/u })
  if ((await groupTab.getAttribute("aria-pressed")) !== "true")
    throw new Error("새 이력번호 넣기 tab is not selected")
  await capture(page, "s2-result-group-tab")
  await ledger.getByRole("button", { name: /^확인 필요 \d+$/u }).click()
  await ledger.getByRole("list", { name: "라벨별 결과" }).getByRole("button").first().click()
  await capture(page, "s2-result-ledger")
  await ledger.getByRole("button", { name: "닫기" }).click()

  await page.getByRole("button", { name: "관리대장 ↔ 라벨 연결" }).click()
  const map = page.getByRole("dialog", { name: "관리대장 ↔ 라벨 연결" })
  await map.getByRole("list", { name: "관리대장 상품과 연결된 라벨" }).waitFor()
  await capture(page, "s4-ledger-map")
  await map.getByRole("button", { name: /수입 목살/u }).click()
  await capture(page, "s4-ledger-map-highlight")

  await map
    .getByRole("button", { name: /가브리살500g/u })
    .first()
    .click()
  const linkPick = page.getByRole("dialog", { name: "이 라벨은 어떤 상품인가요?" })
  await linkPick.getByRole("radio", { name: /미국산/u }).check()
  await linkPick.getByRole("button", { name: "연결하기" }).click()
  await map.getByRole("button", { name: "닫기" }).click()
  const notice = page.getByRole("status").filter({ hasText: "다음 검증 실행 때 반영돼요" })
  await notice.waitFor()
  await page.locator("#main-content").evaluate((element) => {
    element.scrollTop = 0
  })
  await capture(page, "s6-link-applies-next-run")
  await page.setViewportSize({ width: 720, height: 800 })
  await capture(page, "s6-link-applies-next-run-narrow")
  await page.setViewportSize({ width: 1280, height: 800 })
  await notice.getByRole("button", { name: "지금 검증 실행" }).click()
  await notice.waitFor({ state: "detached" })
  await page.getByRole("list", { name: "처리 결과 수" }).waitFor()
  console.log(`UI_SCREENS_PASS: ${evidenceDirectory}`)
} finally {
  await app.close()
  await rm(profile, { force: true, recursive: true })
}
