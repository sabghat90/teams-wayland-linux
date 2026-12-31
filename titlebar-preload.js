const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('titlebar', {
  minimize: () => ipcRenderer.send('window:minimize'),
  toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
  close: () => ipcRenderer.send('window:close'),
  toggleAlwaysOnTop: () => ipcRenderer.send('window:toggle-always-on-top'),
  goBack: () => ipcRenderer.send('nav:back'),
  goForward: () => ipcRenderer.send('nav:forward'),
  reload: () => ipcRenderer.send('nav:reload'),
  openExternal: () => ipcRenderer.send('nav:open-external'),
  toggleMode: () => ipcRenderer.send('mode:toggle'),
  onTitleChange: (cb) => ipcRenderer.on('window:title', (_e, title) => cb(title)),
  onMaximizeChange: (cb) => ipcRenderer.on('window:maximized', (_e, isMax) => cb(isMax)),
  onStateChange: (cb) => ipcRenderer.on('window:state', (_e, state) => cb(state)),
});
