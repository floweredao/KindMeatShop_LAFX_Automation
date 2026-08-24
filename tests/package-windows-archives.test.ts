import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import JSZip from "jszip"
import {
  inspectVerifiedArchiveFile,
  verifiedArchiveFileStream,
} from "../scripts/archive-input-safety.ts"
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
    expect(basename(archives.checksumManifest)).toBe(
      "KindMeatShop-LAFX-Automation-v0.1.4-Windows-x64-SHA256SUMS.txt",
    )
    expect(await readFile(archives.checksumManifest, "utf8")).toBe(
      `${createHash("sha256")
        .update(await readFile(archives.installerArchive))
        .digest("hex")}  ` +
        "KindMeatShop-LAFX-Automation-v0.1.4-Windows-x64-Installer.zip\n" +
        `${createHash("sha256")
          .update(await readFile(archives.portableArchive))
          .digest("hex")}  ` +
        "KindMeatShop-LAFX-Automation-v0.1.4-Windows-x64-Portable.zip\n",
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

test("windows_package_uses_the_square_brand_icon", async () => {
  const packageJson = JSON.parse(await readFile("package.json", "utf8")) as {
    readonly build?: { readonly win?: { readonly icon?: unknown } }
  }
  const icon = await readFile("build/icon.png")

  expect(packageJson.build?.win?.icon).toBe("build/icon.png")
  expect(icon.subarray(1, 4).toString("ascii")).toBe("PNG")
  expect(icon.readUInt32BE(16)).toBe(1024)
  expect(icon.readUInt32BE(20)).toBe(1024)
})

test("release_archives_reject_symlinks_that_escape_the_portable_root", async () => {
  const fixtureRoot = await mkdtemp(join(tmpdir(), "kind-meat-release-symlink-"))
  const installerPath = join(fixtureRoot, "setup.exe")
  const portableDirectory = join(fixtureRoot, "win-unpacked")
  const externalPath = join(fixtureRoot, "external-secret.txt")
  await mkdir(portableDirectory)
  await writeFile(installerPath, "installer")
  await writeFile(externalPath, "must not be archived")
  await symlink(externalPath, join(portableDirectory, "leak.txt"))

  try {
    await expect(
      createWindowsReleaseArchives({
        installerPath,
        portableDirectory,
        releaseDirectory: fixtureRoot,
        version: parseReleaseVersion("0.1.4"),
      }),
    ).rejects.toThrow("symbolic link")
  } finally {
    await rm(fixtureRoot, { force: true, recursive: true })
  }
})

test("release_archive_stream_rejects_a_replaced_file", async () => {
  const fixtureRoot = await mkdtemp(join(tmpdir(), "kind-meat-release-stream-"))
  const filePath = join(fixtureRoot, "app.asar")
  await writeFile(filePath, "original")
  const inspected = await inspectVerifiedArchiveFile(filePath, "app.asar")
  await writeFile(filePath, "replacement")

  try {
    await expect(async () => {
      for await (const _chunk of verifiedArchiveFileStream(inspected)) {
        // Consume the verified stream.
      }
    }).toThrow()
  } finally {
    await rm(fixtureRoot, { force: true, recursive: true })
  }
})
