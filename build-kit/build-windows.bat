@echo off
setlocal
echo Launching RJSP PDF Reader Windows Build Kit...

where powershell >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo ERROR: Windows PowerShell was not found on PATH.
    pause
    exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-windows.ps1" %*
set "EXIT_CODE=%ERRORLEVEL%"

if %EXIT_CODE% NEQ 0 (
    echo.
    echo Build failed with exit code %EXIT_CODE%.
    pause
    exit /b %EXIT_CODE%
)

echo.
echo Installer and Portable EXE generated in the release\ folder.
pause
exit /b 0
