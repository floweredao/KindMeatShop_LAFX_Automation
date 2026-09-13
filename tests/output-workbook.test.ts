import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { access, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Temporal } from "@js-temporal/polyfill"
import ExcelJS from "exceljs"
import { classifyExpiry } from "../src/expiry-policy.ts"
import { parseInventoryTable } from "../src/inventory-table.ts"
import { scanLabelFolder } from "../src/label-inventory.ts"
import { matchLabelsToInventory } from "../src/label-matching.ts"
import type { LabelWorkbookRecord } from "../src/output-workbook.ts"
import { LABEL_DATA_FILE_NAME, writeLabelDataWorkbook } from "../src/output-workbook.ts"
import { makeLafxTestFixture } from "./lafx-test-fixture.ts"

async function pathExists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  )
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex")
}

async function createRecords(root: string): Promise<readonly LabelWorkbookRecord[]> {
  const labelRoot = join(root, "labels")
  await mkdir(labelRoot)
  await writeFile(join(labelRoot, "수입삼겹살(구이용)500g.lafx"), makeLafxTestFixture("grill"))
  await writeFile(join(labelRoot, "항정살500g.lafx"), makeLafxTestFixture("pork"))
  const table = parseInventoryTable([
    ["품목", "상품명", "원산지", "이력번호"],
    ["수입 돼지고기", "수입 삼겹살", "독일", "915047900063"],
    ["수입 돼지고기", "항정살", "칠레산", "912009700435"],
  ])
  if (!table.ok) {
    throw new Error(JSON.stringify(table.error))
  }
  const labels = await scanLabelFolder(labelRoot)
  if (!labels.ok) {
    throw new Error(JSON.stringify(labels.error))
  }
  const matched = matchLabelsToInventory(labels.labels, table.rows)
  if (!matched.ok) {
    throw new Error(JSON.stringify(matched.error))
  }

  const manufacturingDate = Temporal.PlainDate.from("2026-09-01")
  return matched.matches.map((match) => {
    const slaughterStartDate = Temporal.PlainDate.from(
      String(match.inventory.productName) === "항정살" ? "2025-03-05" : "2025-03-16",
    )
    return {
      expiry: classifyExpiry({
        manufacturingDate,
        printedDuration: { unit: "months", value: 6 },
        slaughterStartDate,
      }),
      manufacturingDate,
      match,
      slaughterStartDate,
    }
  })
}

describe("writeLabelDataWorkbook", () => {
  test("session_writes_validated_output_without_mutating_lafx", async () => {
    // Given
    const root = await mkdtemp(join(tmpdir(), "kindmeat-output-"))
    const outputDirectory = join(root, "output")
    const records = await createRecords(root)
    const sourceBytes = await Promise.all(
      records.map((record) => readFile(record.match.label.absolutePath)),
    )

    try {
      // When
      const result = await writeLabelDataWorkbook({
        outputDirectory,
        records,
        sessionId: "session-001",
      })

      // Then
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.archivedPath).toBeNull()
        expect(result.recordCount).toBe(2)
        expect(result.currentPath).toBe(join(outputDirectory, LABEL_DATA_FILE_NAME))
        const workbook = new ExcelJS.Workbook()
        await workbook.xlsx.readFile(result.currentPath)
        const sheet = workbook.getWorksheet("라벨데이터")
        expect(sheet).toBeDefined()
        if (sheet !== undefined) {
          expect(sheet.getCell("A1").text).toBe("라벨경로")
          expect(sheet.getCell("H1").text).toBe("이력번호")
          expect(sheet.getCell("I1").text).toBe("가공년월일")
          expect(sheet.getCell("J1").text).toBe("소비기한")
          expect(sheet.getCell("K1").text).toBe("상태")
          expect(sheet.getCell("I2").text).toBe("2026.09.01")
          expect(sheet.getCell("J2").text).toBe("2027.03.01")
          expect([sheet.getCell("H2").text, sheet.getCell("H3").text].sort()).toEqual([
            "912009700435",
            "915047900063",
          ])
          expect([sheet.getCell("K2").text, sheet.getCell("K3").text].sort()).toEqual([
            "정상",
            "정상",
          ])
        }
      }
      for (const [index, record] of records.entries()) {
        const sourceBeforeWrite = sourceBytes[index]
        expect(sourceBeforeWrite).toBeDefined()
        if (sourceBeforeWrite !== undefined) {
          expect(await readFile(record.match.label.absolutePath)).toEqual(sourceBeforeWrite)
        }
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("atomic_output_archives_previous_current_workbook", async () => {
    // Given
    const root = await mkdtemp(join(tmpdir(), "kindmeat-archive-"))
    const outputDirectory = join(root, "output")
    const records = await createRecords(root)

    try {
      const first = await writeLabelDataWorkbook({
        outputDirectory,
        records: records.slice(0, 1),
        sessionId: "session-001",
      })
      if (!first.ok) {
        throw new Error(JSON.stringify(first.error))
      }
      const firstBytes = await readFile(first.currentPath)

      // When
      const second = await writeLabelDataWorkbook({
        outputDirectory,
        records,
        sessionId: "session-002",
      })

      // Then
      expect(second.ok).toBe(true)
      if (second.ok) {
        expect(second.archivedPath).toBe(
          join(outputDirectory, "archive", "KindMeat_Label_Data.session-002.xlsx"),
        )
        if (second.archivedPath !== null) {
          expect(await readFile(second.archivedPath)).toEqual(firstBytes)
        }
        expect(await readFile(second.currentPath)).not.toEqual(firstBytes)
      }
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("concurrent_publications_preserve_both_successful_workbooks", async () => {
    // Given
    const root = await mkdtemp(join(tmpdir(), "kindmeat-concurrent-output-"))
    const outputDirectory = join(root, "output")
    const records = await createRecords(root)

    try {
      // When
      const [first, second] = await Promise.all([
        writeLabelDataWorkbook({
          outputDirectory,
          records: records.slice(0, 1),
          sessionId: "session-a",
        }),
        writeLabelDataWorkbook({
          outputDirectory,
          records: records.slice(1),
          sessionId: "session-b",
        }),
      ])

      // Then
      if (!first.ok) {
        throw new Error(JSON.stringify(first.error))
      }
      if (!second.ok) {
        throw new Error(JSON.stringify(second.error))
      }
      const archivedPaths = [first.archivedPath, second.archivedPath].filter(
        (path): path is string => path !== null,
      )
      expect(archivedPaths).toHaveLength(1)
      const currentSha256 = sha256(await readFile(first.currentPath))
      const archivedSha256 = sha256(await readFile(archivedPaths[0] ?? ""))
      expect(new Set([currentSha256, archivedSha256])).toEqual(
        new Set([first.sha256, second.sha256]),
      )
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("archive_symlink_cannot_move_previous_workbook_outside_output_root", async () => {
    // Given
    const root = await mkdtemp(join(tmpdir(), "kindmeat-symlink-output-"))
    const outputDirectory = join(root, "output")
    const externalDirectory = join(root, "external")
    const records = await createRecords(root)

    try {
      const first = await writeLabelDataWorkbook({
        outputDirectory,
        records: records.slice(0, 1),
        sessionId: "first",
      })
      if (!first.ok) {
        throw new Error(JSON.stringify(first.error))
      }
      await mkdir(externalDirectory)
      await symlink(
        externalDirectory,
        join(outputDirectory, "archive"),
        process.platform === "win32" ? "junction" : "dir",
      )

      // When
      const second = await writeLabelDataWorkbook({
        outputDirectory,
        records: records.slice(1),
        sessionId: "second",
      })

      // Then
      expect(second).toEqual({ ok: false, error: { kind: "output_failed" } })
      expect(await readdir(externalDirectory)).toEqual([])
      expect(await pathExists(first.currentPath)).toBe(true)
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("temporary_workbook_change_before_publication_blocks_the_swap", async () => {
    const root = await mkdtemp(join(tmpdir(), "kindmeat-output-temporary-race-"))
    const outputDirectory = join(root, "output")
    const records = await createRecords(root)

    try {
      const result = await writeLabelDataWorkbook({
        beforePublicationVerification: async (temporaryPath) => {
          await writeFile(temporaryPath, "tampered")
        },
        outputDirectory,
        records,
        sessionId: "temporary-workbook-race",
      })

      expect(result.ok).toBe(false)
      if (result.ok) {
        throw new Error("Expected temporary workbook mutation to block publication")
      }
      expect(result.error.kind).toBe("output_failed")
      expect(await pathExists(join(outputDirectory, LABEL_DATA_FILE_NAME))).toBe(false)
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("atomic_output_preserves_previous_generation_on_failure", async () => {
    // Given
    const root = await mkdtemp(join(tmpdir(), "kindmeat-rollback-"))
    const outputDirectory = join(root, "output")
    const records = await createRecords(root)

    try {
      const first = await writeLabelDataWorkbook({
        outputDirectory,
        records: records.slice(0, 1),
        sessionId: "session-001",
      })
      if (!first.ok) {
        throw new Error(JSON.stringify(first.error))
      }
      const firstBytes = await readFile(first.currentPath)
      await mkdir(join(outputDirectory, "archive", "KindMeat_Label_Data.session-002.xlsx"), {
        recursive: true,
      })

      // When
      const second = await writeLabelDataWorkbook({
        outputDirectory,
        records,
        sessionId: "session-002",
      })

      // Then
      expect(second).toEqual({ ok: false, error: { kind: "output_failed" } })
      expect(await readFile(first.currentPath)).toEqual(firstBytes)
      expect(
        (await readdir(outputDirectory)).some((name) => name.includes("session-002.tmp")),
      ).toBe(false)
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("forbidden_record_blocks_output_before_filesystem_write", async () => {
    // Given
    const root = await mkdtemp(join(tmpdir(), "kindmeat-forbidden-"))
    const outputDirectory = join(root, "output")
    const records = await createRecords(root)
    const manufacturingDate = Temporal.PlainDate.from("2026-09-01")
    const slaughterStartDate = Temporal.PlainDate.from("2024-09-08")
    const firstRecord = records[0]
    if (firstRecord === undefined) {
      throw new Error("Expected a prepared label record")
    }
    const forbidden = {
      ...firstRecord,
      expiry: classifyExpiry({
        manufacturingDate,
        printedDuration: { unit: "months", value: 6 },
        slaughterStartDate,
      }),
      manufacturingDate,
      slaughterStartDate,
    }

    try {
      // When
      const result = await writeLabelDataWorkbook({
        outputDirectory,
        records: [forbidden],
        sessionId: "session-001",
      })

      // Then
      expect(result).toEqual({
        ok: false,
        error: {
          kind: "forbidden_record",
          relativePath: forbidden.match.label.relativePath,
        },
      })
      expect(await pathExists(outputDirectory)).toBe(false)
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })
})
