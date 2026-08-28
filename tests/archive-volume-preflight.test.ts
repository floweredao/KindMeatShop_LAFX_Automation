import { expect, test } from "bun:test"
import * as outputModule from "../src/patched-label-output.ts"

type VolumeCheck = (
  outputPath: string,
  archivePath: string,
  platform: NodeJS.Platform,
) => Promise<boolean>

test("archive_preflight_rejects_a_different_windows_drive_before_publication", async () => {
  const candidate = Reflect.get(outputModule, "archivePathsShareVolume")
  expect(typeof candidate).toBe("function")
  if (typeof candidate !== "function") return
  const check = candidate as VolumeCheck

  expect(await check("C:\\KindMeat\\Output", "C:\\KindMeat\\Archive", "win32")).toBe(true)
  expect(await check("C:\\KindMeat\\Output", "D:\\KindMeat\\Archive", "win32")).toBe(false)
})
