import { expect, test } from "bun:test"
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readFileSha256 } from "../src/source-integrity.ts"

test("inventory_source_hash_rejects_a_file_above_the_workbook_budget", async () => {
  const directory = await mkdtemp(join(tmpdir(), "kindmeat-source-integrity-"))
  const workbookPath = join(directory, "inventory.xlsx")
  await writeFile(workbookPath, "")
  await truncate(workbookPath, 20 * 1024 * 1024 + 1)

  try {
    expect(await readFileSha256(workbookPath)).toBeNull()
  } finally {
    await rm(directory, { force: true, recursive: true })
  }
})
