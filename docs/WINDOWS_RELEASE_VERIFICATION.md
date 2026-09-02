# Windows release verification

Every GitHub release includes these three assets:

- `KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Installer.zip`
- `KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Portable.zip`
- `KindMeatShop-LAFX-Automation-v<version>-Windows-x64-SHA256SUMS.txt`

Before opening either ZIP, download the matching `SHA256SUMS.txt` from the same release.
In Windows PowerShell, run this in the download folder:

```powershell
Get-FileHash .\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Installer.zip -Algorithm SHA256
Get-FileHash .\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Portable.zip -Algorithm SHA256
Get-Content .\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-SHA256SUMS.txt
```

Each displayed hash must exactly match the line for the file with the same name. Do not install
or open an archive when its hash differs or the checksum manifest is unavailable.

## Manual publication policy

Releases are always published manually. There is no tag-triggered release workflow.

1. Update `package.json` and `Version_History.md`, then commit.
2. Run `bun run check`, `bun audit`, and `bun run package:windows`.
3. Push `main`.
4. Wait for the exact commit's `Windows safety gate` workflow to pass. It verifies the repository,
   dependencies, archive contents, Electron fuses, packaged application launch, and packaged SQLite
   runtime before uploading the `windows-x64` artifact.
5. Download that verified artifact:

```powershell
gh run download <RUN_ID> --name windows-x64 --dir release\verified
```

6. Verify the two ZIPs against the downloaded `SHA256SUMS.txt`.
7. Create and push the annotated version tag:

```powershell
git tag -a v<version> -m "v<version>"
git push origin v<version>
```

8. Publish the three verified files manually:

```powershell
gh release create v<version> `
  release\verified\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Installer.zip `
  release\verified\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Portable.zip `
  release\verified\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-SHA256SUMS.txt `
  --title "v<version>" --generate-notes --verify-tag
```

9. Download the published assets into a new directory and byte-compare them with the verified
   workflow artifacts. A release is incomplete until all three files match.
