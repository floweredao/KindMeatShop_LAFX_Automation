function pathSegments(path: string): readonly string[] {
  return path
    .normalize("NFKC")
    .split(/[\\/]+/u)
    .filter((segment) => segment.length > 0)
}

export function isColdStorageLabelPath(sourceRootPath: string, relativePath: string): boolean {
  return [...pathSegments(sourceRootPath), ...pathSegments(relativePath)].includes("냉장")
}
