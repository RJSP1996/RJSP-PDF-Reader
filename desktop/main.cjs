const { app, BrowserWindow, dialog, ipcMain, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const versionMeta = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../version.json'), 'utf8')
);

const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
let dataRoot = isPortable
  ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'RJSP-PDF-Reader-Data')
  : app.getPath('userData');

try {
  if (!fs.existsSync(dataRoot)) {
    fs.mkdirSync(dataRoot, { recursive: true });
  }
} catch {
  dataRoot = app.getPath('userData');
  try {
    if (!fs.existsSync(dataRoot)) {
      fs.mkdirSync(dataRoot, { recursive: true });
    }
  } catch {
    // Ignore if OS blocks write
  }
}

const WINDOW_STATE_FILE = path.join(dataRoot, 'window-state.json');
const SETTINGS_FILE = path.join(dataRoot, 'settings.json');
const SESSION_FILE = path.join(dataRoot, 'session-tabs.json');

let mainWindow = null;
let pendingLaunchFiles = [];

function extractPdfArgs(argv) {
  return argv.filter(
    (arg) =>
      typeof arg === 'string' &&
      !arg.startsWith('-') &&
      arg.toLowerCase().endsWith('.pdf') &&
      fs.existsSync(arg)
  );
}

function clampBoundsToWorkArea(saved, workArea) {
  const minW = Math.min(960, workArea.width);
  const minH = Math.min(640, workArea.height);
  const width = Math.min(workArea.width, Math.max(minW, saved.width || 1360));
  const height = Math.min(workArea.height, Math.max(minH, saved.height || 860));
  const maxX = workArea.x + workArea.width - width;
  const maxY = workArea.y + workArea.height - height;
  const x = Math.min(maxX, Math.max(workArea.x, saved.x ?? workArea.x + Math.round((workArea.width - width) / 2)));
  const y = Math.min(maxY, Math.max(workArea.y, saved.y ?? workArea.y + Math.round((workArea.height - height) / 2)));
  return { x, y, width, height };
}

function loadWindowBounds() {
  const primary = screen.getPrimaryDisplay().workArea;
  try {
    const raw = JSON.parse(fs.readFileSync(WINDOW_STATE_FILE, 'utf8'));
    const display = screen.getDisplayMatching(raw).workArea || primary;
    return {
      ...clampBoundsToWorkArea(raw, display),
      isMaximized: Boolean(raw.isMaximized),
    };
  } catch {
    const defaultW = Math.min(1360, Math.round(primary.width * 0.86));
    const defaultH = Math.min(860, Math.round(primary.height * 0.86));
    return {
      ...clampBoundsToWorkArea({ width: defaultW, height: defaultH }, primary),
      isMaximized: false,
    };
  }
}

function saveWindowBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const isMaximized = mainWindow.isMaximized();
    const bounds = isMaximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    fs.writeFileSync(
      WINDOW_STATE_FILE,
      JSON.stringify({ ...bounds, isMaximized }, null, 2),
      'utf8'
    );
  } catch {
    // Ignore disk write failure
  }
}

function sendFilesToRenderer(files) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  for (const filePath of files) {
    try {
      const bytes = fs.readFileSync(filePath);
      mainWindow.webContents.send('rjsp:open-file', {
        fileName: path.basename(filePath),
        filePath,
        bytes,
      });
    } catch {
      // Ignore unreadable launch file
    }
  }
}

function resolveIconPath() {
  const candidates = [];
  if (app.isPackaged) {
    candidates.push(
      path.join(process.resourcesPath, 'app.asar.unpacked/build-kit/icons/rjsp-pdf-reader.ico')
    );
  }
  candidates.push(path.join(__dirname, '../build-kit/icons/rjsp-pdf-reader.ico'));
  return candidates.find((p) => fs.existsSync(p));
}

function createMainWindow() {
  const initialBounds = loadWindowBounds();
  const iconPath = resolveIconPath();

  mainWindow = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: 880,
    minHeight: 580,
    frame: false,
    backgroundColor: '#181a1f',
    icon: iconPath,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      additionalArguments: [`--rjsp-version=${versionMeta.version}`],
    },
  });

  if (initialBounds.isMaximized) {
    mainWindow.maximize();
  }

  const distIndex = path.join(__dirname, '../dist/index.html');
  if (fs.existsSync(distIndex)) {
    mainWindow.loadFile(distIndex);
  } else {
    mainWindow.loadURL('http://localhost:3000');
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (pendingLaunchFiles.length > 0) {
      sendFilesToRenderer(pendingLaunchFiles);
      pendingLaunchFiles = [];
    }
  });

  const emitWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('rjsp:window-state', {
      isMaximized: mainWindow.isMaximized(),
      isFullScreen: mainWindow.isFullScreen(),
    });
  };

  mainWindow.on('maximize', emitWindowState);
  mainWindow.on('unmaximize', emitWindowState);
  mainWindow.on('enter-full-screen', emitWindowState);
  mainWindow.on('leave-full-screen', emitWindowState);
  mainWindow.on('resize', saveWindowBounds);
  mainWindow.on('move', saveWindowBounds);
  mainWindow.on('close', saveWindowBounds);
}

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  pendingLaunchFiles = extractPdfArgs(process.argv);

  app.on('second-instance', (_event, commandLine) => {
    const files = extractPdfArgs(commandLine);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      if (files.length > 0) sendFilesToRenderer(files);
    }
  });

  app.whenReady().then(() => {
    if (process.platform === 'win32') {
      app.setAppUserModelId(versionMeta.appId || 'com.rjsp.pdfreader');
    }
    createMainWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

// Native Window IPC
ipcMain.on('rjsp:win-minimize', () => mainWindow?.minimize());
ipcMain.on('rjsp:win-toggle-max', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('rjsp:win-close', () => mainWindow?.close());
ipcMain.on('rjsp:win-fullscreen', (_e, flag) => mainWindow?.setFullScreen(Boolean(flag)));

// Native Open PDF Dialog
ipcMain.handle('rjsp:open-pdf-dialog', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Open PDF Document — RJSP PDF Reader',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
  });
  if (res.canceled || res.filePaths.length === 0) return null;
  return res.filePaths.map((fp) => ({
    fileName: path.basename(fp),
    filePath: fp,
    bytes: fs.readFileSync(fp),
  }));
});

// Native Save / Save As Dialog
ipcMain.handle('rjsp:save-pdf-file', async (_e, payload) => {
  if (!payload || !payload.bytes) return { saved: false };
  let targetPath = payload.filePath;
  if (!targetPath) {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Save PDF — RJSP PDF Reader',
      defaultPath: payload.fileName || 'Document.pdf',
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return { saved: false };
    targetPath = res.filePath;
  }
  const buffer = ArrayBuffer.isView(payload.bytes)
    ? Buffer.from(payload.bytes.buffer, payload.bytes.byteOffset, payload.bytes.byteLength)
    : Buffer.from(payload.bytes);
  fs.writeFileSync(targetPath, buffer);
  return {
    saved: true,
    filePath: targetPath,
    fileName: path.basename(targetPath),
  };
});

// Native Print
ipcMain.handle('rjsp:print', async () => {
  if (!mainWindow) return;
  mainWindow.webContents.print({ silent: false, printBackground: true });
});

// Local Settings Persistence (Portable folder or Windows AppData)
ipcMain.handle('rjsp:load-settings', async () => {
  try {
    if (!fs.existsSync(SETTINGS_FILE)) return null;
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch {
    return null;
  }
});

ipcMain.handle('rjsp:save-settings', async (_e, settings) => {
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8');
  } catch {
    // Ignore
  }
});

// Per-user Windows .pdf file association via HKCU (no admin privileges required)
ipcMain.handle('rjsp:set-file-association', async (_e, enabled) => {
  if (process.platform !== 'win32') return true;
  const exePath = process.execPath;
  return new Promise((resolve) => {
    if (!enabled) {
      execFile('reg.exe', ['delete', 'HKCU\\Software\\Classes\\RJSP.PDFReader', '/f'], () =>
        resolve(true)
      );
      return;
    }
    const cmds = [
      ['add', 'HKCU\\Software\\Classes\\RJSP.PDFReader', '/ve', '/d', 'RJSP PDF Document', '/f'],
      [
        'add',
        'HKCU\\Software\\Classes\\RJSP.PDFReader\\DefaultIcon',
        '/ve',
        '/d',
        `"${exePath}",0`,
        '/f',
      ],
      [
        'add',
        'HKCU\\Software\\Classes\\RJSP.PDFReader\\shell\\open\\command',
        '/ve',
        '/d',
        `"${exePath}" "%1"`,
        '/f',
      ],
      ['add', 'HKCU\\Software\\Classes\\.pdf\\OpenWithProgids', '/v', 'RJSP.PDFReader', '/t', 'REG_SZ', '/d', '', '/f'],
    ];
    let idx = 0;
    const runNext = () => {
      if (idx >= cmds.length) return resolve(true);
      execFile('reg.exe', cmds[idx++], () => runNext());
    };
    runNext();
  });
});

// Restore previously open PDF tabs on Windows launch
ipcMain.handle('rjsp:save-session-tabs', async (_e, session) => {
  try {
    const safeTabs = Array.isArray(session?.tabs)
      ? session.tabs
          .filter((t) => typeof t?.filePath === 'string' && t.filePath.length > 0 && fs.existsSync(t.filePath))
          .slice(0, 16)
          .map((t) => ({
            filePath: t.filePath,
            fileName: path.basename(t.filePath),
            currentPage: Number.isFinite(t.currentPage) ? t.currentPage : 1,
          }))
      : [];
    fs.writeFileSync(
      SESSION_FILE,
      JSON.stringify(
        {
          tabs: safeTabs,
          activeFilePath: typeof session?.activeFilePath === 'string' ? session.activeFilePath : null,
        },
        null,
        2
      ),
      'utf8'
    );
  } catch {
    // Ignore
  }
});

ipcMain.handle('rjsp:load-session-tabs', async () => {
  try {
    if (!fs.existsSync(SESSION_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
    if (!raw || !Array.isArray(raw.tabs)) return null;
    const loaded = [];
    for (const item of raw.tabs) {
      if (typeof item?.filePath === 'string' && fs.existsSync(item.filePath)) {
        loaded.push({
          filePath: item.filePath,
          fileName: path.basename(item.filePath),
          currentPage: Number.isFinite(item.currentPage) ? item.currentPage : 1,
          bytes: fs.readFileSync(item.filePath),
        });
      }
    }
    return {
      tabs: loaded,
      activeFilePath: typeof raw.activeFilePath === 'string' ? raw.activeFilePath : null,
    };
  } catch {
    return null;
  }
});

// Per-user Windows Explorer right-click menu ("Open with RJSP PDF Reader")
ipcMain.handle('rjsp:set-context-menu', async (_e, enabled) => {
  if (process.platform !== 'win32') return true;
  const exePath = process.execPath;
  const key = 'HKCU\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell\\RJSPPDFReader';
  return new Promise((resolve) => {
    if (!enabled) {
      execFile('reg.exe', ['delete', key, '/f'], () => resolve(true));
      return;
    }
    const cmds = [
      ['add', key, '/ve', '/d', 'Open with RJSP PDF Reader', '/f'],
      ['add', key, '/v', 'Icon', '/t', 'REG_SZ', '/d', `"${exePath}",0`, '/f'],
      ['add', `${key}\\command`, '/ve', '/d', `"${exePath}" "%1"`, '/f'],
    ];
    let idx = 0;
    const runNext = () => {
      if (idx >= cmds.length) return resolve(true);
      execFile('reg.exe', cmds[idx++], () => runNext());
    };
    runNext();
  });
});

ipcMain.handle('rjsp:get-version', async () => versionMeta.version);

// Installed Computer Fonts Scanner & Safe Reader
function getAllowedFontDirectories() {
  const dirs = [];
  if (process.platform === 'win32') {
    const winDir = process.env.WINDIR || 'C:\\Windows';
    dirs.push(path.join(winDir, 'Fonts'));
    if (process.env.LOCALAPPDATA) {
      dirs.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'));
    }
  } else if (process.platform === 'darwin') {
    dirs.push('/System/Library/Fonts', '/Library/Fonts');
    if (process.env.HOME) dirs.push(path.join(process.env.HOME, 'Library', 'Fonts'));
  } else {
    dirs.push('/usr/share/fonts', '/usr/local/share/fonts');
    if (process.env.HOME) dirs.push(path.join(process.env.HOME, '.local', 'share', 'fonts'));
  }
  return dirs.filter((d) => {
    try {
      return d && fs.existsSync(d) && fs.statSync(d).isDirectory();
    } catch {
      return false;
    }
  });
}

function parseTrueTypeNameTable(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const header = Buffer.alloc(12);
      if (fs.readSync(fd, header, 0, 12, 0) < 12) return null;
      const numTables = header.readUInt16BE(4);
      if (numTables > 128) return null;
      const tableDir = Buffer.alloc(numTables * 16);
      if (fs.readSync(fd, tableDir, 0, numTables * 16, 12) < numTables * 16) return null;

      let nameOffset = -1;
      let nameLength = 0;
      for (let i = 0; i < numTables; i++) {
        const off = i * 16;
        const tag = tableDir.toString('ascii', off, off + 4);
        if (tag === 'name') {
          nameOffset = tableDir.readUInt32BE(off + 8);
          nameLength = tableDir.readUInt32BE(off + 12);
          break;
        }
      }
      if (nameOffset < 0 || nameLength <= 6 || nameLength > 1024 * 512) return null;

      const nameBuf = Buffer.alloc(nameLength);
      if (fs.readSync(fd, nameBuf, 0, nameLength, nameOffset) < 6) return null;
      const count = nameBuf.readUInt16BE(2);
      const storageOffset = nameBuf.readUInt16BE(4);

      const decodeRecord = (platformID, strBuf) => {
        if (platformID === 3 || platformID === 0) {
          // UTF-16BE
          const swapped = Buffer.alloc(strBuf.length);
          for (let j = 0; j + 1 < strBuf.length; j += 2) {
            swapped[j] = strBuf[j + 1];
            swapped[j + 1] = strBuf[j];
          }
          return swapped.toString('utf16le').replace(/\0/g, '').trim();
        }
        return strBuf.toString('latin1').replace(/\0/g, '').trim();
      };

      let family = '';
      let style = '';
      let fullName = '';
      for (let i = 0; i < count; i++) {
        const recOff = 6 + i * 12;
        if (recOff + 12 > nameBuf.length) break;
        const platformID = nameBuf.readUInt16BE(recOff);
        const nameID = nameBuf.readUInt16BE(recOff + 6);
        const len = nameBuf.readUInt16BE(recOff + 8);
        const strOff = storageOffset + nameBuf.readUInt16BE(recOff + 10);
        if (strOff + len > nameBuf.length || len <= 0) continue;
        if (nameID !== 1 && nameID !== 2 && nameID !== 4) continue;
        const val = decodeRecord(platformID, nameBuf.subarray(strOff, strOff + len));
        if (!val) continue;
        if (nameID === 1 && (!family || platformID === 3)) family = val;
        if (nameID === 2 && (!style || platformID === 3)) style = val;
        if (nameID === 4 && (!fullName || platformID === 3)) fullName = val;
      }
      if (!family && !fullName) return null;
      return {
        family: family || fullName,
        style: style || 'Regular',
        fullName: fullName || (style && style !== 'Regular' ? `${family} ${style}` : family),
      };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

const allowedFontFilesSet = new Set();

function scanInstalledSystemFonts() {
  allowedFontFilesSet.clear();
  const dirs = getAllowedFontDirectories();
  const results = [];
  const seenKeys = new Set();

  const walk = (dir, depth) => {
    if (depth > 3) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const fullPath = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(fullPath, depth + 1);
      } else if (ent.isFile()) {
        const lower = ent.name.toLowerCase();
        if (!lower.endsWith('.ttf') && !lower.endsWith('.otf')) continue;
        const parsed = parseTrueTypeNameTable(fullPath);
        const baseName = ent.name.replace(/\.(ttf|otf)$/i, '').replace(/[_-]+/g, ' ');
        const family = parsed?.family || baseName;
        const style = parsed?.style || 'Regular';
        const fullName = parsed?.fullName || family;
        const dedupKey = `${fullName.toLowerCase()}`;
        if (seenKeys.has(dedupKey)) continue;
        seenKeys.add(dedupKey);
        const resolved = path.resolve(fullPath);
        allowedFontFilesSet.add(resolved);
        results.push({
          id: `sys-${results.length}-${family.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          family,
          fullName,
          style,
          source: 'desktop',
          filePath: resolved,
        });
      }
    }
  };

  for (const d of dirs) {
    walk(d, 0);
  }
  results.sort((a, b) => a.fullName.localeCompare(b.fullName));
  return results;
}

ipcMain.handle('rjsp:list-system-fonts', async () => {
  return scanInstalledSystemFonts();
});

ipcMain.handle('rjsp:read-system-font', async (_e, filePath) => {
  if (typeof filePath !== 'string' || !filePath) return null;
  const resolved = path.resolve(filePath);
  if (!allowedFontFilesSet.has(resolved)) {
    // Re-scan once if cache empty
    if (allowedFontFilesSet.size === 0) scanInstalledSystemFonts();
    if (!allowedFontFilesSet.has(resolved)) return null;
  }
  try {
    return await fs.promises.readFile(resolved);
  } catch {
    return null;
  }
});
