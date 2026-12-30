# RJSP PDF Reader - Automated Windows Build Kit (Installer + Portable)
# Author: RJSP (Rodney Jan S. Parian)
# Usage:
#   .\build-kit\build-windows.ps1            (uses pre-built dist/ packaged in the kit)
#   .\build-kit\build-windows.ps1 -RebuildUI (reinstalls frontend deps & rebuilds dist/)

param(
    [switch]$RebuildUI
)

$ErrorActionPreference = "Stop"

function Invoke-Checked {
    param(
        [Parameter(Mandatory = $true)][string]$Label,
        [Parameter(Mandatory = $true)][scriptblock]$Command
    )
    & $Command
    if ($LASTEXITCODE -ne 0) {
        throw "$Label failed with exit code $LASTEXITCODE."
    }
}

$KitRoot = Split-Path -Parent $PSScriptRoot
Set-Location $KitRoot

# 1. Verify required kit metadata and icons
$VersionFile = Join-Path $KitRoot "version.json"
if (-not (Test-Path $VersionFile)) {
    throw "Missing version.json at '$VersionFile'. Make sure you extracted the entire Build Kit archive."
}
$VersionJson = Get-Content -Raw -Path $VersionFile | ConvertFrom-Json
$AppVersion = $VersionJson.version
Write-Host "=== RJSP PDF Reader Windows Build Kit v$AppVersion ===" -ForegroundColor Cyan

$IconFile = Join-Path $KitRoot "build-kit/icons/rjsp-pdf-reader.ico"
if (-not (Test-Path $IconFile)) {
    throw "Missing application icon at '$IconFile'."
}

# 2. Verify Node.js (>= 18) and npm
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js 20+ is required to package the Windows installer. Download from https://nodejs.org/"
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "npm was not found on PATH. Reinstall Node.js 20+ from https://nodejs.org/"
}
$NodeVersionRaw = (& node -v).Trim()
$NodeMajor = 0
if ($NodeVersionRaw -match '^v(\d+)\.') {
    $NodeMajor = [int]$Matches[1]
}
if ($NodeMajor -lt 18) {
    throw "Node.js 18+ is required (detected $NodeVersionRaw). Please upgrade from https://nodejs.org/"
}
Write-Host "Detected Node.js $NodeVersionRaw" -ForegroundColor DarkGray

# 3. Reuse pre-built dist/ unless -RebuildUI is specified or dist/ is missing
$DistIndex = Join-Path $KitRoot "dist/index.html"
$DistAssets = Join-Path $KitRoot "dist/assets"
$NeedsFrontendBuild = $RebuildUI -or (-not (Test-Path $DistIndex)) -or (-not (Test-Path $DistAssets))

if ($NeedsFrontendBuild) {
    if (-not (Test-Path (Join-Path $KitRoot "node_modules"))) {
        Write-Host "[1/4] Installing frontend dependencies..." -ForegroundColor Yellow
        Invoke-Checked "npm install (frontend)" { npm install }
    } else {
        Write-Host "[1/4] Using existing frontend node_modules..." -ForegroundColor DarkGray
    }

    Write-Host "[2/4] Compiling shared Web & Desktop UI (dist/)..." -ForegroundColor Yellow
    Invoke-Checked "npm run build" { npm run build }
} else {
    Write-Host "[1/4] Pre-built dist/ detected - skipping frontend npm install." -ForegroundColor Green
    Write-Host "[2/4] Reusing compiled shared UI (pass -RebuildUI to force a fresh compile)." -ForegroundColor Green
}

if (-not (Test-Path $DistIndex)) {
    throw "Missing '$DistIndex'. Run with -RebuildUI to rebuild the frontend."
}
$DistPdfjs = Join-Path $KitRoot "dist/pdfjs"
if (-not (Test-Path $DistPdfjs)) {
    throw "Missing offline PDF.js resources at '$DistPdfjs'. Run with -RebuildUI or re-extract the Build Kit."
}

# 4. Stage minimal clean Electron packaging workspace
$DesktopStage = Join-Path $KitRoot ".desktop-build"
if (Test-Path $DesktopStage) {
    try {
        Remove-Item -Recurse -Force $DesktopStage
    } catch {
        throw "Could not remove old staging folder '$DesktopStage'. Close any running RJSP PDF Reader or explorer windows inside it and retry. Details: $($_.Exception.Message)"
    }
}
New-Item -ItemType Directory -Path $DesktopStage | Out-Null

Copy-Item -Recurse -Force (Join-Path $KitRoot "dist") (Join-Path $DesktopStage "dist")

# Never bundle the downloadable Build Kit ZIP inside the installed Windows application
$StagedDownloads = Join-Path $DesktopStage "dist/downloads"
if (Test-Path $StagedDownloads) {
    Remove-Item -Recurse -Force $StagedDownloads
}

Copy-Item -Recurse -Force (Join-Path $KitRoot "desktop") (Join-Path $DesktopStage "desktop")
New-Item -ItemType Directory -Path (Join-Path $DesktopStage "build-kit/icons/png") -Force | Out-Null
Copy-Item -Force $IconFile (Join-Path $DesktopStage "build-kit/icons/rjsp-pdf-reader.ico")
Copy-Item -Force (Join-Path $KitRoot "build-kit/icons/png/icon-256.png") (Join-Path $DesktopStage "build-kit/icons/png/icon-256.png")
Copy-Item -Force $VersionFile (Join-Path $DesktopStage "version.json")
Copy-Item -Force (Join-Path $KitRoot "desktop/package.json") (Join-Path $DesktopStage "package.json")

# Disable automatic code-signing certificate lookup for unsigned local builds
$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"

Push-Location $DesktopStage
try {
    Write-Host "[3/4] Installing Electron runtime & Windows DLLs..." -ForegroundColor Yellow
    Invoke-Checked "npm install (desktop runtime)" { npm install --no-audit --no-fund }

    Write-Host "[4/4] Packaging Windows x64 Offline Installer (.exe) & Portable Edition (.exe)..." -ForegroundColor Yellow
    if (-not (Test-Path (Join-Path $DesktopStage "desktop/build/installer.nsh"))) {
        throw "Missing desktop/build/installer.nsh inside staging folder. Re-extract the complete Build Kit."
    }
    & npx electron-builder --config desktop/electron-builder.yml --win --publish never
    if ($LASTEXITCODE -ne 0) {
        Write-Host ""
        Write-Host "TIP: If electron-builder failed while extracting winCodeSign with 'Cannot create symbolic link : A required privilege is not held by the client', either:" -ForegroundColor Yellow
        Write-Host "  1) Enable Windows 'Developer Mode' (Settings -> System -> For developers), OR" -ForegroundColor Yellow
        Write-Host "  2) Right-click build-windows.bat and select 'Run as administrator'." -ForegroundColor Yellow
        throw "electron-builder failed with exit code $LASTEXITCODE."
    }

    $StageRelease = Join-Path $DesktopStage "release"
    $BuiltExes = Get-ChildItem -Path $StageRelease -Filter "*.exe" -File -ErrorAction SilentlyContinue
    if (-not $BuiltExes -or $BuiltExes.Count -eq 0) {
        throw "electron-builder exited 0, but no .exe artifacts were found in '$StageRelease'."
    }

    $ReleaseOut = Join-Path $KitRoot "release"
    if (-not (Test-Path $ReleaseOut)) {
        New-Item -ItemType Directory -Path $ReleaseOut | Out-Null
    }

    Write-Host ""
    Write-Host "Build complete! Output files in: $ReleaseOut" -ForegroundColor Green
    foreach ($Exe in $BuiltExes) {
        $DestPath = Join-Path $ReleaseOut $Exe.Name
        Copy-Item -Force $Exe.FullName $DestPath
        $SizeMB = [Math]::Round($Exe.Length / 1MB, 2)
        $Hash = (Get-FileHash -Path $DestPath -Algorithm SHA256).Hash
        Write-Host ("  - {0} ({1} MB)  SHA-256: {2}" -f $Exe.Name, $SizeMB, $Hash) -ForegroundColor Cyan
    }
}
finally {
    Pop-Location
}
