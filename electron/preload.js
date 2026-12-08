const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  openPdfFiles: (options) => ipcRenderer.invoke('pdf:open-files', options),
  saveFile: (payload) => ipcRenderer.invoke('pdf:save-file', payload),
  saveMultipleFiles: (payload) => ipcRenderer.invoke('pdf:save-multiple', payload),
  openPath: (targetPath) => ipcRenderer.invoke('shell:open-path', targetPath),
  showInFolder: (targetPath) => ipcRenderer.invoke('shell:show-in-folder', targetPath),
  getAppInfo: () => ipcRenderer.invoke('app:get-info')
});
