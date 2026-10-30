import { stat } from "node:fs/promises"
import { scanLabelFolder } from "../../../src/label-inventory.ts"
import type { DesktopLabelListResult } from "./contracts.ts"

export async function listDesktopLabelFiles(labelFolder: string): Promise<DesktopLabelListResult> {
  const scanned = await scanLabelFolder(labelFolder)
  if (!scanned.ok)
    return {
      kind: "unavailable",
      message: "원본 라벨 폴더의 파일 목록을 불러올 수 없습니다. 설정과 폴더를 확인하세요.",
    }
  // Modification times tell when a manual exception label was edited again; a label whose time
  // cannot be read is listed without one.
  const labels = await Promise.all(
    scanned.labels.map(async (label) => {
      try {
        return {
          modifiedAt: (await stat(label.absolutePath)).mtime.toISOString(),
          relativePath: label.relativePath,
        }
      } catch {
        return null
      }
    }),
  )
  return {
    kind: "loaded",
    labelFolder: scanned.rootPath,
    labels: labels.filter((label) => label !== null),
    relativePaths: scanned.labels.map((label) => label.relativePath),
  }
}
