import { execFile } from "node:child_process"
import { lstat, realpath } from "node:fs/promises"
import path from "node:path"
import type { DesktopSplitLabelFolderResult } from "./contracts.ts"

export const beefLabelFolderName = "소고기"
export const porkLabelFolderName = "돼지고기"
export const leftSplitFolderEnvironmentVariable = "KINDMEAT_SPLIT_LEFT_FOLDER"
export const rightSplitFolderEnvironmentVariable = "KINDMEAT_SPLIT_RIGHT_FOLDER"
export const powerShellTimeoutMilliseconds = 30_000

export type SplitLabelFolderInvocation = {
  readonly env: Readonly<Record<string, string>>
  readonly script: string
}

export type SplitLabelFolderDependencies = {
  readonly platform: NodeJS.Platform
  readonly runPowerShell: (invocation: SplitLabelFolderInvocation) => Promise<boolean>
}

/**
 * Static PowerShell program. Folder paths are never interpolated into this text; they are
 * read from the two environment variables above so that a configured path can never become
 * script syntax.
 */
export const splitLabelFolderScript = `$ErrorActionPreference = 'Stop'
$script:arranged = $false

function Invoke-SplitLabelFolders {
  $leftFolder = $env:KINDMEAT_SPLIT_LEFT_FOLDER
  $rightFolder = $env:KINDMEAT_SPLIT_RIGHT_FOLDER
  if ([string]::IsNullOrWhiteSpace($leftFolder) -or [string]::IsNullOrWhiteSpace($rightFolder)) {
    return
  }
  if (-not (Test-Path -LiteralPath $leftFolder -PathType Container)) { return }
  if (-not (Test-Path -LiteralPath $rightFolder -PathType Container)) { return }

  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -Namespace KindMeat -Name NativeWindow -MemberDefinition @'
[DllImport("user32.dll", SetLastError = true)]
public static extern bool MoveWindow(IntPtr window, int x, int y, int width, int height, bool repaint);
[DllImport("user32.dll", SetLastError = true)]
public static extern bool ShowWindow(IntPtr window, int command);
'@

  $shell = New-Object -ComObject Shell.Application

  function Find-ExplorerWindow {
    param([Parameter(Mandatory = $true)][string] $Folder)
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $deadline) {
      foreach ($window in @($shell.Windows())) {
        $self = $null
        try { $self = $window.Document.Folder.Self } catch { $self = $null }
        if ($null -ne $self -and $self.Path -eq $Folder) { return $window }
      }
      Start-Sleep -Milliseconds 100
    }
    return $null
  }

  $shell.Open($leftFolder)
  $leftWindow = Find-ExplorerWindow -Folder $leftFolder
  $shell.Open($rightFolder)
  $rightWindow = Find-ExplorerWindow -Folder $rightFolder
  if ($null -eq $leftWindow -or $null -eq $rightWindow) { return }

  $workingArea = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $leftWidth = [int][Math]::Floor($workingArea.Width / 2)
  $rightWidth = $workingArea.Width - $leftWidth
  $restoreCommand = 9
  $leftHandle = [IntPtr][int64] $leftWindow.HWND
  $rightHandle = [IntPtr][int64] $rightWindow.HWND

  [KindMeat.NativeWindow]::ShowWindow($leftHandle, $restoreCommand) | Out-Null
  [KindMeat.NativeWindow]::ShowWindow($rightHandle, $restoreCommand) | Out-Null
  $movedLeft = [KindMeat.NativeWindow]::MoveWindow($leftHandle, $workingArea.X, $workingArea.Y, $leftWidth, $workingArea.Height, $true)
  $movedRight = [KindMeat.NativeWindow]::MoveWindow($rightHandle, ($workingArea.X + $leftWidth), $workingArea.Y, $rightWidth, $workingArea.Height, $true)
  if (-not $movedLeft -or -not $movedRight) {
    try { $leftWindow.Quit() } catch {}
    try { $rightWindow.Quit() } catch {}
    return
  }

  $script:arranged = $true
}

try { Invoke-SplitLabelFolders | Out-Null } catch { $script:arranged = $false }
if ($script:arranged) { exit 0 }
exit 1
`

const unavailableResult: DesktopSplitLabelFolderResult = {
  kind: "unavailable",
  message:
    "수정한 소고기와 돼지고기 폴더를 좌우로 열 수 없습니다. 검증 결과에 두 폴더가 있는지 확인하세요.",
}

async function resolveRealChildDirectory(
  outputFolder: string,
  childName: string,
): Promise<string | null> {
  const candidate = path.join(outputFolder, childName)
  try {
    const entry = await lstat(candidate)
    if (!entry.isDirectory() || entry.isSymbolicLink()) {
      return null
    }
    const [realOutputFolder, realCandidate] = await Promise.all([
      realpath(outputFolder),
      realpath(candidate),
    ])
    return realCandidate === path.join(realOutputFolder, childName) ? realCandidate : null
  } catch {
    return null
  }
}

export async function hasSplitLabelFolders(outputFolder: string): Promise<boolean> {
  const folders = await Promise.all([
    resolveRealChildDirectory(outputFolder, beefLabelFolderName),
    resolveRealChildDirectory(outputFolder, porkLabelFolderName),
  ])
  return folders.every((folder) => folder !== null)
}

export async function openSplitLabelFolders(
  outputFolder: string,
  dependencies: SplitLabelFolderDependencies,
): Promise<DesktopSplitLabelFolderResult> {
  const configuredFolder = outputFolder.trim()
  if (dependencies.platform !== "win32" || configuredFolder === "") {
    return unavailableResult
  }

  const [leftFolder, rightFolder] = await Promise.all([
    resolveRealChildDirectory(configuredFolder, beefLabelFolderName),
    resolveRealChildDirectory(configuredFolder, porkLabelFolderName),
  ])
  if (leftFolder === null || rightFolder === null) {
    return unavailableResult
  }

  try {
    const arranged = await dependencies.runPowerShell({
      env: {
        [leftSplitFolderEnvironmentVariable]: leftFolder,
        [rightSplitFolderEnvironmentVariable]: rightFolder,
      },
      script: splitLabelFolderScript,
    })
    return arranged ? { kind: "opened" } : unavailableResult
  } catch {
    return unavailableResult
  }
}

export function runWindowsPowerShell(invocation: SplitLabelFolderInvocation): Promise<boolean> {
  const systemRoot = process.env["SystemRoot"] ?? process.env["WINDIR"] ?? "C:\\Windows"
  return new Promise((resolve) => {
    execFile(
      resolveWindowsPowerShellExecutable(systemRoot),
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", invocation.script],
      {
        env: {
          ...invocation.env,
          PSModulePath: path.win32.join(
            systemRoot,
            "System32",
            "WindowsPowerShell",
            "v1.0",
            "Modules",
          ),
          SystemRoot: systemRoot,
          TEMP: process.env["TEMP"],
          TMP: process.env["TMP"],
          WINDIR: systemRoot,
        },
        killSignal: "SIGKILL",
        maxBuffer: 1024 * 1024,
        timeout: powerShellTimeoutMilliseconds,
        windowsHide: true,
      },
      (error) => {
        resolve(error === null)
      },
    )
  })
}

export function resolveWindowsPowerShellExecutable(systemRoot: string): string {
  return path.win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
}
