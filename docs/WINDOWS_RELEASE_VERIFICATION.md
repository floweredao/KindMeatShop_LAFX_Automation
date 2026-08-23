# Windows release verification

Every GitHub release and release-email delivery includes these three assets:

- `KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Installer.zip`
- `KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Portable.zip`
- `KindMeatShop-LAFX-Automation-v<version>-Windows-x64-SHA256SUMS.txt`

Before opening either ZIP, download the matching `SHA256SUMS.txt` from the same release or
email. In Windows PowerShell, run this in the download folder:

```powershell
Get-FileHash .\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Installer.zip -Algorithm SHA256
Get-FileHash .\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Portable.zip -Algorithm SHA256
Get-Content .\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-SHA256SUMS.txt
```

Each displayed hash must exactly match the line for the file with the same name. Do not install
or open an archive when its hash differs or the checksum manifest is unavailable. Current Windows
artifacts are not Authenticode-signed; checksum verification confirms download integrity and the
release asset identity, not publisher identity.
