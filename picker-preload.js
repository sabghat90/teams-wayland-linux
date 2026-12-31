const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('screenPicker', {
  onSources: (callback) => ipcRenderer.on('screen-picker:sources', (_event, sources) => callback(sources)),
  select: (id) => ipcRenderer.send('screen-picker:select', id),
  cancel: () => ipcRenderer.send('screen-picker:cancel'),
});
