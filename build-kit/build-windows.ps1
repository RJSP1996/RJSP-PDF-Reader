# RJSP PDF Reader — Automated Windows Build Kit (Installer + Portable)
# Author: RJSP (Rodney Jan S. Parian)

$ErrorActionPreference = "Stop"

$KitRoot = Split-Path -Parent $PSScriptRoot
Set-Location $KitRoot

$VersionJson = Get-Content -Raw -Path (Join-Path $KitRoot "version.json") | ConvertFrom-Json
$AppVersion = $VersionJson.version
Write-Host "=== RJSP PDF Reader Windows Build Kit v$AppVersion ===" -ForegroundColor Cyan

# 1. Verify Node.js
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js 20+ is required to package the Windows installer. Download from https://nodejs.org/"
}

# 2. Build shared production UI if dist/ is missing or outdated
if (-not (Test-Path "node_modules")) {
    Write-Host "[1/4] Installing frontend dependencies..." -ForegroundColor Yellow
    npm install
}

Write-Host "[2/4] Compiling shared Web & Desktop UI (dist/)..." -ForegroundColor Yellow
npm run build

# 3. Install Windows Desktop Runtime (Electron + electron-builder + NSIS + Chromium/FFmpeg/Angle/SwiftShader DLLs)
$DesktopStage = Join-Path $KitRoot ".desktop-build"
if (Test-Path $DesktopStage) { Remove-Item -Recurse -Force $DesktopStage }
New-Item -ItemType Directory -Path $DesktopStage | Out-Null

Copy-Item -Recurse -Force "dist" (Join-Path $DesktopStage "dist")
Copy-Item -Recurse -Force "desktop" (Join-Path $DesktopStage "desktop")
New-Item -ItemType Directory -Path (Join-Path $DesktopStage "build-kit/icons/png") | Out-Null
Copy-Item -Force "build-kit/icons/rjsp-pdf-reader.ico" (Join-Path $DesktopStage "build-kit/icons/rjsp-pdf-reader.ico")
Copy-Item -Force "build-kit/icons/png/icon-256.png" (Join-Path $DesktopStage "build-kit/icons/png/icon-256.png")
Copy-Item -Force "version.json" (Join-Path $DesktopStage "version.json")
Copy-Item -Force "desktop/package.json" (Join-Path $DesktopStage "package.json")

Push-Location $DesktopStage
try {
    Write-Host "[3/4] Installing Electron runtime & Windows DLLs..." -ForegroundColor Yellow
    npm install

    Write-Host "[4/4] Packaging Windows x64 Offline Installer (.exe) & Portable Edition (.exe)..." -ForegroundColor Yellow
    npx electron-builder --config desktop/electron-builder.yml --win

    $ReleaseOut = Join-Path $KitRoot "release"
    if (-not (Test-Path $ReleaseOut)) { New-Item -ItemType Directory -Path $ReleaseOut | Out-Null }
    Copy-Item -Force (Join-Path $DesktopStage "release/*.exe") $ReleaseOut
    Write-Host "Build complete! Output files in: $ReleaseOut" -ForegroundColor Green
}
finally {
    Pop-Location
}
