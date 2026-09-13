import { describe, expect, spyOn, test } from "bun:test"
import * as fsPromises from "node:fs/promises"
import { mkdir, mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  maximumLabelFileBytes,
  parseLabelFileName,
  scanLabelFolder,
} from "../src/label-inventory.ts"
import { makeLafxTestFixture } from "./lafx-test-fixture.ts"

async function createTemporaryLabelFolder(): Promise<string> {
  return mkdtemp(join(tmpdir(), "kindmeat-labels-"))
}

describe("parseLabelFileName", () => {
  test("label_name_separates_part_processing_and_weight_without_renaming", () => {
    // Given
    const fileName = "수입삼겹살(숯불용)500g.lafx"

    // When
    const result = parseLabelFileName(fileName)

    // Then
    expect(result).toEqual({
      ok: true,
      value: {
        fileName,
        partName: "수입삼겹살",
        processing: "숯불용",
        weight: "500g",
      },
    })
  })

  test("label_name_accepts_part_and_weight_without_processing", () => {
    // Given
    const fileName = "항정살 500g.lafx"

    // When
    const result = parseLabelFileName(fileName)

    // Then
    expect(result).toEqual({
      ok: true,
      value: {
        fileName,
        partName: "항정살",
        processing: null,
        weight: "500g",
      },
    })
  })

  test("label_name_accepts_weight_before_processing", () => {
    // Given
    const fileName = "수입 삼겹살500g(숯불용).lafx"

    // When
    const result = parseLabelFileName(fileName)

    // Then
    expect(result).toEqual({
      ok: true,
      value: {
        fileName,
        partName: "수입 삼겹살",
        processing: "숯불용",
        weight: "500g",
      },
    })
  })

  test("label_name_preserves_origin_after_processing", () => {
    // Given
    const fileName = "통삼겹살500g(에어프라이용)(오스트리아).lafx"

    // When
    const result = parseLabelFileName(fileName)

    // Then
    expect(result).toEqual({
      ok: true,
      value: {
        fileName,
        partName: "통삼겹살(오스트리아)",
        processing: "에어프라이용",
        weight: "500g",
      },
    })
  })

  test("label_name_rejects_non_lafx_extension", () => {
    // Given
    const fileName = "항정살 500g.xlsx"

    // When
    const result = parseLabelFileName(fileName)

    // Then
    expect(result).toEqual({ ok: false, error: { kind: "invalid_label_filename", fileName } })
  })
})

describe("scanLabelFolder", () => {
  test("label_inventory_preserves_distinct_processing_templates_and_bytes", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    const category = join(root, "돼지고기")
    await mkdir(category)
    const grillPath = join(category, "수입삼겹살(구이용)500g.lafx")
    const charcoalPath = join(category, "수입삼겹살(숯불용)500g.lafx")
    const grillBytes = makeLafxTestFixture("구이용")
    const charcoalBytes = makeLafxTestFixture("숯불용")
    await writeFile(grillPath, grillBytes)
    await writeFile(charcoalPath, charcoalBytes)

    try {
      // When
      const result = await scanLabelFolder(root)

      // Then
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.labels.map((label) => label.relativePath)).toEqual([
          "돼지고기/수입삼겹살(구이용)500g.lafx",
          "돼지고기/수입삼겹살(숯불용)500g.lafx",
        ])
        expect(result.labels.map((label) => label.processing)).toEqual(["구이용", "숯불용"])
        expect(result.labels.map((label) => label.size)).toEqual([
          grillBytes.byteLength,
          charcoalBytes.byteLength,
        ])
        expect(new Set(result.labels.map((label) => label.sha256)).size).toBe(2)
      }
      expect(await readFile(grillPath)).toEqual(Buffer.from(grillBytes))
      expect(await readFile(charcoalPath)).toEqual(Buffer.from(charcoalBytes))
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("label_inventory_blocks_folder_without_lafx_files", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    await writeFile(join(root, "메모.txt"), "라벨 없음", "utf8")

    try {
      // When
      const result = await scanLabelFolder(root)

      // Then
      expect(result).toEqual({ ok: false, error: { kind: "no_label_files" } })
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("label_inventory_discovers_lafx_before_targeted_edit_validation", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    const labelPath = join(root, "항정살500g.lafx")
    await writeFile(labelPath, "not a label", "utf8")

    try {
      // When
      const result = await scanLabelFolder(root)

      // Then
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.labels).toHaveLength(1)
        expect(result.labels[0]?.relativePath).toBe("항정살500g.lafx")
        expect(result.labels[0]?.size).toBe(Buffer.byteLength("not a label"))
      }
      expect(await readFile(labelPath, "utf8")).toBe("not a label")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("label_inventory_blocks_invalid_folder_path", async () => {
    // Given
    const root = " "

    // When
    const result = await scanLabelFolder(root)

    // Then
    expect(result).toEqual({ ok: false, error: { kind: "invalid_path" } })
  })

  test("label_inventory_rejects_oversized_files_before_reading_them", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    const labelPath = join(root, "대용량갈비살500g.lafx")
    await writeFile(labelPath, Buffer.alloc(64 * 1024 * 1024 + 1))

    try {
      // When
      const result = await scanLabelFolder(root)

      // Then
      expect(result).toEqual({
        ok: false,
        error: { kind: "label_file_too_large", relativePath: "대용량갈비살500g.lafx" },
      })
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("label_inventory_rejects_excessive_directory_depth", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    let directory = root
    for (let depth = 0; depth < 33; depth += 1) {
      directory = join(directory, `depth-${depth}`)
      await mkdir(directory)
    }
    await writeFile(join(directory, "항정살500g.lafx"), "label")

    try {
      // When
      const result = await scanLabelFolder(root)

      // Then
      expect(result.ok).toBe(false)
      if (result.ok) {
        throw new Error("Expected excessive label directory depth")
      }
      expect(String(result.error.kind)).toBe("folder_too_deep")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("label_inventory_rejects_excessive_directory_entries", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    for (let index = 0; index < 1025; index += 1) {
      await writeFile(join(root, `note-${index}.txt`), "")
    }
    await writeFile(join(root, "항정살500g.lafx"), "label")

    try {
      // When
      const result = await scanLabelFolder(root)

      // Then
      expect(result.ok).toBe(false)
      if (result.ok) {
        throw new Error("Expected excessive label folder entries")
      }
      expect(String(result.error.kind)).toBe("too_many_entries")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("label_inventory_rejects_excessive_label_count", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    for (let index = 0; index < 513; index += 1) {
      await writeFile(join(root, `부위${index}500g.lafx`), "label")
    }

    try {
      // When
      const result = await scanLabelFolder(root)

      // Then
      expect(result.ok).toBe(false)
      if (result.ok) {
        throw new Error("Expected excessive label file count")
      }
      expect(String(result.error.kind)).toBe("too_many_label_files")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("label_inventory_rejects_excessive_aggregate_label_bytes", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    for (let index = 0; index < 5; index += 1) {
      const labelPath = join(root, `대용량부위${index}500g.lafx`)
      await writeFile(labelPath, "")
      await truncate(labelPath, 52 * 1024 * 1024)
    }

    try {
      // When
      const result = await scanLabelFolder(root)

      // Then
      expect(result.ok).toBe(false)
      if (result.ok) {
        throw new Error("Expected excessive aggregate label bytes")
      }
      expect(String(result.error.kind)).toBe("label_folder_too_large")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  test("label_inventory_rejects_a_file_that_grows_after_the_metadata_check", async () => {
    // Given
    const root = await createTemporaryLabelFolder()
    const labelPath = join(root, "변경라벨500g.lafx")
    await writeFile(labelPath, "small")
    const originalStat = fsPromises.stat
    const statSpy = spyOn(fsPromises, "stat").mockImplementation((async (
      path: Parameters<typeof fsPromises.stat>[0],
    ) => {
      const metadata = await originalStat(path)
      if (String(path) === labelPath) {
        await truncate(labelPath, maximumLabelFileBytes + 1)
      }
      return metadata
    }) as typeof fsPromises.stat)
    const readFileSpy = spyOn(fsPromises, "readFile")

    try {
      // When
      const result = await scanLabelFolder(root)

      // Then
      expect(result.ok).toBe(false)
      if (result.ok) {
        throw new Error("Expected a bounded label read failure")
      }
      expect(result.error).toEqual({
        kind: "label_file_too_large",
        relativePath: "변경라벨500g.lafx",
      })
      expect(readFileSpy).not.toHaveBeenCalled()
    } finally {
      readFileSpy.mockRestore()
      statSpy.mockRestore()
      await rm(root, { force: true, recursive: true })
    }
  })
})
