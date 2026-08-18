import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import JSZip from "jszip"
import {
  createWindowsReleaseArchives,
  parseReleaseVersion,
} from "../scripts/package-windows-archives.ts"

test("release_archives_include_english_program_name_and_version", async () => {
  // Given
  const fixtureRoot = await mkdtemp(join(tmpdir(), "kind-meat-release-"))
  const installerPath = join(fixtureRoot, "setup.exe")
  const portableDirectory = join(fixtureRoot, "win-unpacked")
  await mkdir(join(portableDirectory, "resources"), { recursive: true })
  await writeFile(installerPath, "installer")
  await writeFile(join(portableDirectory, "KindMeatShop.exe"), "portable")
  await writeFile(join(portableDirectory, "resources", "app.asar"), "application")

  try {
    // When
    const archives = await createWindowsReleaseArchives({
      installerPath,
      portableDirectory,
      releaseDirectory: fixtureRoot,
      version: parseReleaseVersion("0.1.4"),
    })

    // Then
    expect(basename(archives.installerArchive)).toBe(
      "KindMeatShop-LAFX-Automation-v0.1.4-Windows-x64-Installer.zip",
    )
    expect(basename(archives.portableArchive)).toBe(
      "KindMeatShop-LAFX-Automation-v0.1.4-Windows-x64-Portable.zip",
    )

    const installerZip = await JSZip.loadAsync(await readFile(archives.installerArchive))
    expect(Object.keys(installerZip.files)).toEqual([
      "KindMeatShop-LAFX-Automation-v0.1.4-Windows-x64-Setup.exe",
    ])

    const portableZip = await JSZip.loadAsync(await readFile(archives.portableArchive))
    expect(Object.keys(portableZip.files).sort()).toEqual([
      "KindMeatShop-LAFX-Automation-v0.1.4-Windows-x64-Portable/",
      "KindMeatShop-LAFX-Automation-v0.1.4-Windows-x64-Portable/KindMeatShop.exe",
      "KindMeatShop-LAFX-Automation-v0.1.4-Windows-x64-Portable/resources/",
      "KindMeatShop-LAFX-Automation-v0.1.4-Windows-x64-Portable/resources/app.asar",
    ])
  } finally {
    await rm(fixtureRoot, { force: true, recursive: true })
  }
})
