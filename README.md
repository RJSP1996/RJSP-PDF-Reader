# RJSP PDF Reader

**Version:** 1.6.0  
**Made by:** RJSP (Rodney Jan S. Parian)

RJSP PDF Reader is a fast, lightweight, 100% offline Windows desktop PDF reader, annotator, and document toolkit built around **one shared UI implementation** across both the Web UI Preview and the native Windows desktop executable.

## Key Highlights

- **100% Offline Execution**: Zero internet calls, zero remote fonts, zero cloud uploads, zero telemetry, zero ads.
- **Identical Web Preview & Native Desktop UI**: Single React + TypeScript + Tailwind codebase rendered natively inside an isolated Windows Electron frame with custom native minimize, maximize/restore, and close controls.
- **Fast Virtualized PDF Engine**: Local `pdfjs-dist` worker rendering with cancellation tokens, lazy page bitmap cleanup, clickable internal & safe external hyperlinks, selectable text layer, Hand Tool drag panning, and high-DPI scaling.
- **Installed Computer Fonts & Pro Toolkit**: Automatic local OS font detection (`fontkit` TrueType/OpenType PDF embedding), undo/redo history, draggable & resizable annotations and PNG/JPEG images, text-snap markup, rich multi-line text boxes (size, bold, italic, align, background fill), rubber stamps, visual redaction boxes with permanent rasterization, annotation & AcroForm flattening, metadata/XMP scrubbing, offline 128-bit RC4 password protection & permissions, side-by-side PDF compare with synced scrolling & Markdown diff report, interactive PDF form filling & saving, Visual Page Crop tool, visual drag-reorder page organizer with blank page insertion & page duplication, and watermarks/headers/page numbering.
- **Reading Comfort & Productivity**: Keyboard Command Palette (`Ctrl+K`), Auto-Scroll reading mode, Reading Focus Ruler, Night Mode Invert & Sepia page tints, Full-Screen Presentation Slideshow (`F5`), offline Read Aloud TTS, full-document `.txt`/`.md` text export, clickable search results list, inline bookmark rename, filterable annotations panel with JSON backup export/import & Markdown summary export, and automatic open-tab session restore on Windows launch.
- **Dual Windows Distribution**:
  - **Offline Windows Installer (`RJSP-PDF-Reader-Setup-1.6.0-x64.exe`)** — safe per-user or all-users NSIS installer with `Open with` & Explorer right-click menu ("Open with RJSP PDF Reader")
  - **Portable Edition (`RJSP-PDF-Reader-Portable-1.6.0-x64.exe`)**

## Building the Windows Installer & Portable EXE

1. Extract `RJSP-PDF-Reader-Build-Kit-v1.6.0.zip`.
2. Double-click `build-kit\build-windows.bat` (or run `powershell -ExecutionPolicy Bypass -File build-kit\build-windows.ps1`).
3. Collect the compiled executables in `release\`:
   - `RJSP-PDF-Reader-Setup-1.6.0-x64.exe`
   - `RJSP-PDF-Reader-Portable-1.6.0-x64.exe`
