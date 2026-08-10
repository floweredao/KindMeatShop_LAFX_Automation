import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import type { LabelFile } from "./label-inventory.ts"

export async function readFileSha256(path: string): Promise<string | null> {
  try {
    const bytes = await readFile(path)
    return createHash("sha256").update(bytes).digest("hex")
  } catch (error) {
    if (error instanceof Error) {
      return null
    }
    throw error
  }
}

export function labelInventoriesMatch(
  initial: readonly LabelFile[],
  current: readonly LabelFile[],
): boolean {
  return (
    initial.length === current.length &&
    initial.every((label, index) => {
      const currentLabel = current[index]
      return (
        currentLabel !== undefined &&
        label.relativePath === currentLabel.relativePath &&
        label.size === currentLabel.size &&
        label.sha256 === currentLabel.sha256
      )
    })
  )
}
