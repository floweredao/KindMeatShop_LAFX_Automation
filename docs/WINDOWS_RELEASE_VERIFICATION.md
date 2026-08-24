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
or open an archive when its hash differs or the checksum manifest is unavailable.

GitHub CLI가 설치되어 있으면 세 자산의 GitHub build-provenance attestation도 확인합니다.

```powershell
gh attestation verify .\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Installer.zip --repo petergrapher/KindMeatShop_LAFX_Automation
gh attestation verify .\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Portable.zip --repo petergrapher/KindMeatShop_LAFX_Automation
gh attestation verify .\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-SHA256SUMS.txt --repo petergrapher/KindMeatShop_LAFX_Automation
```

Installer ZIP을 푼 뒤 setup executable의 Authenticode 상태가 `Valid`인지 확인합니다.

```powershell
Get-AuthenticodeSignature .\KindMeatShop-LAFX-Automation-v<version>-Windows-x64-Setup.exe
```

Starting with the next release after 0.3.2, publication is allowed only from the signed Windows
release workflow. The workflow requires all of the following:

- an annotated Git tag whose signature GitHub verifies;
- the `WINDOWS_CERTIFICATE_BASE64` and `WINDOWS_CERTIFICATE_PASSWORD` repository secrets;
- the actor listed in the `RELEASE_SIGNERS` repository variable;
- the expected signer certificate in the `WINDOWS_CERTIFICATE_THUMBPRINT` repository variable;
- approval through a protection rule on the `windows-release` GitHub environment;
- an Authenticode-valid packaged executable;
- the complete repository, dependency-audit, Electron-fuse, and Windows archive gates;
- a GitHub build-provenance attestation for all three release assets.

Release 0.3.2 and earlier remain unsigned historical artifacts. Their checksum manifests verify
download integrity but cannot authenticate the publisher.
