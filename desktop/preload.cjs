const { contextBridge, ipcRenderer } = require('electron');

const versionArg = process.argv.find((arg) => arg.startsWith('--rjsp-version='));
const appVersion = versionArg ? versionArg.slice('--rjsp-version='.length) : '1.7.0';

contextBridge.exposeInMainWorld('rjspDesktop', {
  isDesktop: true,
  appVersion,
  platform: process.platform,
  minimizeWindow: () => ipcRenderer.send('rjsp:win-minimize'),
  toggleMaximizeWindow: () => ipcRenderer.send('rjsp:win-toggle-max'),
  closeWindow: () => ipcRenderer.send('rjsp:win-close'),
  setFullScreen: (flag) => ipcRenderer.send('rjsp:win-fullscreen', Boolean(flag)),
  onWindowStateChange: (cb) => {
    const handler = (_e, state) => cb(state);
    ipcRenderer.on('rjsp:window-state', handler);
    return () => ipcRenderer.removeListener('rjsp:window-state', handler);
  },
  onOpenFile: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('rjsp:open-file', handler);
    return () => ipcRenderer.removeListener('rjsp:open-file', handler);
  },
  openPdfDialog: () => ipcRenderer.invoke('rjsp:open-pdf-dialog'),
  savePdfFile: (payload) => ipcRenderer.invoke('rjsp:save-pdf-file', payload),
  printWindow: () => ipcRenderer.invoke('rjsp:print'),
  loadSettings: () => ipcRenderer.invoke('rjsp:load-settings'),
  saveSettings: (settings) => ipcRenderer.invoke('rjsp:save-settings', settings),
  setFileAssociation: (enabled) => ipcRenderer.invoke('rjsp:set-file-association', Boolean(enabled)),
  setContextMenu: (enabled) => ipcRenderer.invoke('rjsp:set-context-menu', Boolean(enabled)),
  loadSessionTabs: () => ipcRenderer.invoke('rjsp:load-session-tabs'),
  saveSessionTabs: (session) => ipcRenderer.invoke('rjsp:save-session-tabs', session),
  listSystemFonts: () => ipcRenderer.invoke('rjsp:list-system-fonts'),
  readSystemFont: (filePath) => ipcRenderer.invoke('rjsp:read-system-font', filePath),
});
