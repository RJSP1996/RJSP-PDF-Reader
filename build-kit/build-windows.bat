@echo off
setlocal
echo Launching RJSP PDF Reader Windows Build Kit...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-windows.ps1"
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo Build failed with exit code %ERRORLEVEL%.
    pause
    exit /b %ERRORLEVEL%
)
echo.
echo Installer and Portable EXE generated in the release\ folder.
pause
