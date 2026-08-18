import { scanLabelFolder } from "../../../src/label-inventory.ts"
import type { DesktopLabelListResult } from "./contracts.ts"

export async function listDesktopLabelFiles(labelFolder: string): Promise<DesktopLabelListResult> {
  const scanned = await scanLabelFolder(labelFolder)
  return scanned.ok
    ? {
        kind: "loaded",
        labelFolder: scanned.rootPath,
        relativePaths: scanned.labels.map((label) => label.relativePath),
      }
    : {
        kind: "unavailable",
        message: "원본 라벨 폴더의 파일 목록을 불러올 수 없습니다. 설정과 폴더를 확인하세요.",
      }
}
