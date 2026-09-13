import { createHash } from "node:crypto"
import { isAbsolute, resolve } from "node:path"
import { readRegularFileWithinLimit } from "./bounded-file-read.ts"
import { type LabelFile, maximumLabelFileBytes } from "./label-inventory.ts"
import { maximumPreparedLabelBytes } from "./patched-label-preparation.ts"

export type ImmutableLabelCopy = { readonly relativePath: string; readonly bytes: Buffer }

/** Copies exact snapshot bytes, including unsupported originals that must never be lost. */
export async function readImmutableLabels(
  root: string,
  labels: readonly LabelFile[],
): Promise<readonly ImmutableLabelCopy[]> {
  const result: ImmutableLabelCopy[] = []
  let size = 0
  const paths = new Set<string>()
  for (const label of labels) {
    const segments = label.relativePath.split(/[\\/]/u)
    const expected = resolve(root, ...segments)
    if (
      paths.has(label.relativePath) ||
      isAbsolute(label.relativePath) ||
      segments.some((s) => s === "" || s === "." || s === "..") ||
      expected !== resolve(label.absolutePath)
    )
      throw new Error("Unsafe immutable label path")
    paths.add(label.relativePath)
    const read = await readRegularFileWithinLimit(expected, maximumLabelFileBytes)
    if (
      !read.ok ||
      read.bytes.byteLength !== label.size ||
      createHash("sha256").update(read.bytes).digest("hex") !== label.sha256
    )
      throw new Error("Immutable label source changed")
    size += read.bytes.byteLength
    if (size > maximumPreparedLabelBytes)
      throw new Error("Immutable labels exceed preparation budget")
    result.push({ relativePath: label.relativePath, bytes: read.bytes })
  }
  return result
}
