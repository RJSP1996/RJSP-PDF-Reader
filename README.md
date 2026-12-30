# RJSP PDF Reader

**Version:** 1.0.0  
**Made by:** RJSP (Rodney Jan S. Parian)

RJSP PDF Reader is a fast, lightweight, 100% offline Windows desktop PDF reader, annotator, and document toolkit built around **one shared UI implementation** across both the Web UI Preview and the native Windows desktop executable.

## Key Highlights

- **100% Offline Execution**: Zero internet calls, zero remote fonts, zero cloud uploads, zero telemetry, zero ads.
- **Identical Web Preview & Native Desktop UI**: Single React + TypeScript + Tailwind codebase rendered natively inside an isolated Windows Electron frame with custom native minimize, maximize/restore, and close controls.
- **Fast Virtualized PDF Engine**: Local `pdfjs-dist` worker rendering with cancellation tokens, lazy page bitmap cleanup, selectable text layer, and high-DPI scaling.
- **Built-In PDF Editor & Toolkit**: Local `pdf-lib` engine for saving annotations directly inside PDFs, merging, splitting, extracting, reordering, rotating, compressing, exporting PNG/JPEG pages, and creating PDFs from local files.
- **Dual Windows Distribution**:
  - **Offline Windows Installer (`RJSP-PDF-Reader-Setup-1.0.0-x64.exe`)**
  - **Portable Edition (`RJSP-PDF-Reader-Portable-1.0.0-x64.exe`)**

## Building the Windows Installer & Portable EXE

1. Extract `RJSP-PDF-Reader-Build-Kit-v1.0.0.zip`.
2. Double-click `build-kit\build-windows.bat` (or run `powershell -ExecutionPolicy Bypass -File build-kit\build-windows.ps1`).
3. Collect the compiled executables in `release\`:
   - `RJSP-PDF-Reader-Setup-1.0.0-x64.exe`
   - `RJSP-PDF-Reader-Portable-1.0.0-x64.exe`
