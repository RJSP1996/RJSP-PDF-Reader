# RJSP PDF Reader

**Version:** 2.2.1  
**Made by:** RJSP (Rodney Jan S. Parian)

RJSP PDF Reader is a fast, lightweight, 100% offline Windows desktop PDF reader, annotator, and document toolkit built around **one shared UI implementation** across both the Web UI Preview and the native Windows desktop executable, designed with a familiar Adobe Acrobat-style dark grey workspace and searchable two-pane Preferences dialog.

## Key Highlights

- **100% Offline Execution**: Zero internet calls, zero remote fonts, zero cloud uploads, zero telemetry, zero ads.
- **Adobe Acrobat-Style Desktop UI & Customizable Preferences**: Neutral matte dark grey palette, interactive `File / Edit / View / Tools / Help` menu bar, left vertical Quick-Tools rail, right vertical Document Panels rail, floating bottom-center HUD, and an 8-category Preferences modal covering layout, alignment grid, shadows, reading ruler, Read Aloud speed, annotation defaults, density, text scaling, external link warnings, JSON backup export/import, and Reset Defaults.
- **Fast Virtualized PDF Engine**: Local `pdfjs-dist` worker rendering with cancellation tokens, lazy page bitmap cleanup, clickable internal & safe external hyperlinks, selectable text layer, Hand Tool drag panning, and high-DPI scaling.
- **Comments Review Hub & Advanced Print Studio**: Threaded comment replies, Resolve/Reopen toggles, review statuses, CSV & formatted Summary PDF exports, plus Acrobat-style Print Preview with **Size, Poster Tiling, Multiple (N-Up), and Saddle-Stitch Booklet** modes.
- **PDF Security, Comparison, Metadata & Pro Toolkit**: Offline **AES-256 (V=5, R=6 PDF 2.0)** and legacy RC4-40/RC4-128 **Unlock & Protect PDFs** with encryption auto-detection, **Metadata & Custom Outline Bookmark Editor**, **Side-by-Side PDF Compare with Pixel Diff Overlay**, installed computer font detection (`fontkit` TrueType/OpenType PDF embedding), undo/redo history, draggable & resizable annotations and PNG/JPEG images, rich multi-line text boxes, rubber stamps, visual redaction boxes with permanent rasterization, annotation & AcroForm flattening, interactive PDF form filling & saving, Visual Page Crop tool, drag-reorder page organizer, and watermarks/headers/page numbering.
- **Dual Windows Distribution**:
  - **Offline Windows Installer (`RJSP-PDF-Reader-Setup-2.2.1-x64.exe`)** — safe per-user or all-users NSIS installer with `Open with` & Explorer right-click menu ("Open with RJSP PDF Reader")
  - **Portable Edition (`RJSP-PDF-Reader-Portable-2.2.1-x64.exe`)**

## Building the Windows Installer & Portable EXE

1. Extract `RJSP-PDF-Reader-Build-Kit-v2.2.1.zip`.
2. Double-click `build-kit\build-windows.bat` (or run `powershell -ExecutionPolicy Bypass -File build-kit\build-windows.ps1`).
3. Collect the compiled executables in `release\`:
   - `RJSP-PDF-Reader-Setup-2.2.1-x64.exe`
   - `RJSP-PDF-Reader-Portable-2.2.1-x64.exe`
