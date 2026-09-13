import { lstat, realpath } from "node:fs/promises"
import type { DesktopOpenFolderResult } from "./contracts.ts"

export type OutputFolderDependencies = {
  /** Electron `shell.openPath`: resolves to an empty string on success or an error message. */
  readonly openPath: (targetPath: string) => Promise<string>
}

const missingFolderMessage =
  "출력 폴더를 찾을 수 없습니다. 아카이브로 이동했거나 삭제되었는지 확인하세요."
const openFailedMessage = "출력 폴더를 열지 못했습니다. 파일 탐색기에서 직접 열어 확인하세요."

/** Opens one real output directory; symbolic links and non-directories are never handed to the shell. */
export async function openOutputFolder(
  outputPath: string,
  dependencies: OutputFolderDependencies,
): Promise<DesktopOpenFolderResult> {
  const configured = outputPath.trim()
  if (configured === "") {
    return { kind: "unavailable", message: missingFolderMessage }
  }
  let resolved: string
  try {
    const entry = await lstat(configured)
    if (entry.isSymbolicLink() || !entry.isDirectory()) {
      return { kind: "unavailable", message: missingFolderMessage }
    }
    resolved = await realpath(configured)
  } catch {
    return { kind: "unavailable", message: missingFolderMessage }
  }
  try {
    const failure = await dependencies.openPath(resolved)
    return failure === ""
      ? { kind: "opened", path: resolved }
      : { kind: "unavailable", message: openFailedMessage }
  } catch {
    return { kind: "unavailable", message: openFailedMessage }
  }
}
