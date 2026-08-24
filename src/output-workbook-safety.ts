import { lstat } from "node:fs/promises"

export type WorkbookOutputEntryState = "file" | "missing" | "other"

const workbookTransactions = new Map<string, Promise<void>>()

export async function acquireWorkbookTransaction(
  rootPath: string,
): Promise<{ readonly release: () => void }> {
  const previous = workbookTransactions.get(rootPath) ?? Promise.resolve()
  const gate = Promise.withResolvers<void>()
  const current = previous.then(() => gate.promise)
  workbookTransactions.set(rootPath, current)
  await previous

  return {
    release: () => {
      gate.resolve()
      if (workbookTransactions.get(rootPath) === current) {
        workbookTransactions.delete(rootPath)
      }
    },
  }
}

export async function inspectWorkbookOutputEntry(path: string): Promise<WorkbookOutputEntryState> {
  try {
    const entry = await lstat(path)
    return entry.isFile() ? "file" : "other"
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return "missing"
    }
    throw error
  }
}

export async function isRealDirectoryOrMissing(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory()
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return true
    }
    throw error
  }
}
