# RJSP PDF Reader

**Version:** 1.3.0  
**Made by:** RJSP (Rodney Jan S. Parian)

RJSP PDF Reader is a fast, lightweight, 100% offline Windows desktop PDF reader, annotator, and document toolkit built around **one shared UI implementation** across both the Web UI Preview and the native Windows desktop executable.

## Key Highlights

- **100% Offline Execution**: Zero internet calls, zero remote fonts, zero cloud uploads, zero telemetry, zero ads.
- **Identical Web Preview & Native Desktop UI**: Single React + TypeScript + Tailwind codebase rendered natively inside an isolated Windows Electron frame with custom native minimize, maximize/restore, and close controls.
- **Fast Virtualized PDF Engine**: Local `pdfjs-dist` worker rendering with cancellation tokens, lazy page bitmap cleanup, selectable text layer, Hand Tool drag panning, and high-DPI scaling.
- **Pro Annotation, Redaction, Forms & Privacy**: Undo/Redo history, draggable & resizable annotations, text-snap markup, multi-line text boxes, rubber stamps, visual redaction boxes with permanent rasterization, annotation & AcroForm flattening, metadata/XMP scrubbing, interactive PDF form filling & saving, visual drag-reorder page organizer, and watermarks/headers/page numbering.
- **Reading Comfort & Productivity**: Night Mode Invert & Sepia page tints, Full-Screen Presentation Slideshow (`F5`), offline Read Aloud TTS, clickable search results list, inline bookmark rename, filterable annotations panel with Markdown summary export, and automatic open-tab session restore on Windows launch.
- **Dual Windows Distribution**:
  - **Offline Windows Installer (`RJSP-PDF-Reader-Setup-1.3.0-x64.exe`)** — safe per-user or all-users NSIS installer with `Open with` & Explorer right-click menu ("Open with RJSP PDF Reader")
  - **Portable Edition (`RJSP-PDF-Reader-Portable-1.3.0-x64.exe`)**

## Building the Windows Installer & Portable EXE

1. Extract `RJSP-PDF-Reader-Build-Kit-v1.3.0.zip`.
2. Double-click `build-kit\build-windows.bat` (or run `powershell -ExecutionPolicy Bypass -File build-kit\build-windows.ps1`).
3. Collect the compiled executables in `release\`:
   - `RJSP-PDF-Reader-Setup-1.3.0-x64.exe`
   - `RJSP-PDF-Reader-Portable-1.3.0-x64.exe`
