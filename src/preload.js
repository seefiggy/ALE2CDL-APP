const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ale2cdl', {
  processFiles: (paths) => ipcRenderer.invoke('process-files', paths),
  saveCDLs: (results) => ipcRenderer.invoke('save-cdls', results),
  saveCDLsAlongside: (paths, results) => ipcRenderer.invoke('save-cdls-alongside', paths, results),
  openFileDialog: () => ipcRenderer.invoke('open-file-dialog'),
  setCompactWindow: () => ipcRenderer.invoke('set-compact-window'),
});