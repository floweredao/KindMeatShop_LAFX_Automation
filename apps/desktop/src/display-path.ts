const localizedSegments: Readonly<Record<string, string>> = {
  desktop: "바탕 화면",
  documents: "문서",
  downloads: "다운로드",
}

function isAbsolutePath(value: string): boolean {
  return /^[a-z]:[\\/]/iu.test(value) || value.startsWith("/") || value.startsWith("\\\\")
}

export function formatDisplayPath(path: string): string {
  const value = path.trim()
  if (value === "" || !isAbsolutePath(value)) {
    return path
  }

  let segments = value
    .replace(/\\/gu, "/")
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".")

  if (segments[0] !== undefined && /^[a-z]:$/iu.test(segments[0])) {
    segments = segments.slice(1)
  }
  if (segments[0]?.toLocaleLowerCase("en-US") === "users" && segments.length >= 2) {
    segments = segments.slice(2)
  }

  const localized = segments.map(
    (segment) => localizedSegments[segment.toLocaleLowerCase("en-US")] ?? segment,
  )
  const meaningful = localized.slice(-3)
  return meaningful.length > 0 ? meaningful.join(" › ") : "선택한 위치"
}
