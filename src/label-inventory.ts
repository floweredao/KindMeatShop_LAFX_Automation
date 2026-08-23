import { createHash } from "node:crypto"
import { lstat, readdir, readFile, stat } from "node:fs/promises"
import { basename, extname, join, relative, resolve, sep } from "node:path"
import { z } from "zod"

const LabelFolderPathSchema = z.string().trim().min(1).brand("LabelFolderPath")
const LabelFileNameSchema = z.string().min(1)
export const maximumLabelFileBytes = 64 * 1024 * 1024

export type ParsedLabelFileName = {
  readonly fileName: string
  readonly partName: string
  readonly processing: string | null
  readonly weight: string | null
}

export type LabelFileNameResult =
  | { readonly ok: true; readonly value: ParsedLabelFileName }
  | {
      readonly ok: false
      readonly error: { readonly fileName: string; readonly kind: "invalid_label_filename" }
    }

export type LabelFile = ParsedLabelFileName & {
  readonly absolutePath: string
  readonly relativePath: string
  readonly sha256: string
  readonly size: number
}

export type LabelFolderError =
  | { readonly kind: "invalid_path" }
  | { readonly kind: "not_directory" }
  | { readonly kind: "unreadable_folder" }
  | { readonly kind: "no_label_files" }
  | { readonly kind: "unsafe_symbolic_link"; readonly relativePath: string }
  | { readonly kind: "unsupported_entry"; readonly relativePath: string }
  | { readonly kind: "label_file_too_large"; readonly relativePath: string }
  | { readonly fileName: string; readonly kind: "invalid_label_filename" }

export type LabelFolderResult =
  | { readonly ok: true; readonly labels: readonly LabelFile[]; readonly rootPath: string }
  | { readonly ok: false; readonly error: LabelFolderError }

function normalizeVisibleText(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ")
}

function portableRelativePath(rootPath: string, targetPath: string): string {
  return relative(rootPath, targetPath).split(sep).join("/")
}

export function parseLabelFileName(input: unknown): LabelFileNameResult {
  const parsedFileName = LabelFileNameSchema.safeParse(input)
  const fileName = parsedFileName.success ? parsedFileName.data : String(input)
  if (!parsedFileName.success || !fileName.toLocaleLowerCase("en-US").endsWith(".lafx")) {
    return { ok: false, error: { fileName, kind: "invalid_label_filename" } }
  }

  let stem = normalizeVisibleText(fileName.slice(0, -5))
  const weightMatch = stem.match(/(\d+(?:[.,]\d+)?)\s*(kg|g)(?=\s*(?:\([^()]*\)\s*)*$)/iu)
  const weight =
    weightMatch === null
      ? null
      : `${weightMatch[1]?.replace(",", ".") ?? ""}${weightMatch[2]?.toLocaleLowerCase("en-US") ?? ""}`
  if (weightMatch?.index !== undefined) {
    stem =
      `${stem.slice(0, weightMatch.index)}${stem.slice(weightMatch.index + weightMatch[0].length)}`.trim()
  }

  const descriptorBlock = stem.match(/(?:\s*\([^()]*\))+\s*$/u)
  const descriptors =
    descriptorBlock === null
      ? []
      : [...descriptorBlock[0].matchAll(/\(([^()]*)\)/gu)].map((match) =>
          normalizeVisibleText(match[1] ?? ""),
        )
  const processing = descriptors.at(0) ?? null
  if (descriptorBlock?.index !== undefined) {
    stem = stem.slice(0, descriptorBlock.index).trim()
  }

  const partName = normalizeVisibleText(stem)
  if (partName.length === 0 || processing === "") {
    return { ok: false, error: { fileName, kind: "invalid_label_filename" } }
  }

  return {
    ok: true,
    value: { fileName, partName, processing, weight },
  }
}

export async function scanLabelFolder(input: unknown): Promise<LabelFolderResult> {
  const folderPath = LabelFolderPathSchema.safeParse(input)
  if (!folderPath.success) {
    return { ok: false, error: { kind: "invalid_path" } }
  }

  const rootPath = resolve(folderPath.data)
  try {
    const rootStat = await lstat(rootPath)
    if (rootStat.isSymbolicLink()) {
      return { ok: false, error: { kind: "unsafe_symbolic_link", relativePath: "." } }
    }
    if (!rootStat.isDirectory()) {
      return { ok: false, error: { kind: "not_directory" } }
    }

    const pendingDirectories = [rootPath]
    const labelPaths: string[] = []
    while (pendingDirectories.length > 0) {
      const directoryPath = pendingDirectories.pop()
      if (directoryPath === undefined) {
        break
      }

      const entries = await readdir(directoryPath, { withFileTypes: true })
      for (const entry of entries) {
        const entryPath = join(directoryPath, entry.name)
        const relativePath = portableRelativePath(rootPath, entryPath)
        if (entry.isSymbolicLink()) {
          return { ok: false, error: { kind: "unsafe_symbolic_link", relativePath } }
        }
        if (entry.isDirectory()) {
          pendingDirectories.push(entryPath)
          continue
        }
        if (entry.isFile()) {
          if (extname(entry.name).toLocaleLowerCase("en-US") === ".lafx") {
            labelPaths.push(entryPath)
          }
          continue
        }
        return { ok: false, error: { kind: "unsupported_entry", relativePath } }
      }
    }

    labelPaths.sort((left, right) =>
      portableRelativePath(rootPath, left).localeCompare(
        portableRelativePath(rootPath, right),
        "ko-KR",
      ),
    )
    if (labelPaths.length === 0) {
      return { ok: false, error: { kind: "no_label_files" } }
    }

    const labels: LabelFile[] = []
    for (const absolutePath of labelPaths) {
      const parsedName = parseLabelFileName(basename(absolutePath))
      if (!parsedName.ok) {
        return { ok: false, error: parsedName.error }
      }
      const fileStat = await stat(absolutePath)
      if (fileStat.size > maximumLabelFileBytes) {
        return {
          ok: false,
          error: {
            kind: "label_file_too_large",
            relativePath: portableRelativePath(rootPath, absolutePath),
          },
        }
      }
      const bytes = await readFile(absolutePath)
      labels.push({
        ...parsedName.value,
        absolutePath,
        relativePath: portableRelativePath(rootPath, absolutePath),
        sha256: createHash("sha256").update(bytes).digest("hex"),
        size: bytes.byteLength,
      })
    }

    return { ok: true, labels, rootPath }
  } catch (error) {
    if (error instanceof Error) {
      return { ok: false, error: { kind: "unreadable_folder" } }
    }
    throw error
  }
}
