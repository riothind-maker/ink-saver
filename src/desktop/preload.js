'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('inkDesktop', {
  save: (name, bytes) => ipcRenderer.invoke('ink:save', String(name), bytes),
  openForPrint: (name, bytes) => ipcRenderer.invoke('ink:print', String(name), bytes),
  reveal: (p) => ipcRenderer.invoke('ink:reveal', String(p)),
  info: () => ipcRenderer.invoke('ink:info'),
  checkForUpdate: () => ipcRenderer.invoke('ink:check'),
  restart: () => ipcRenderer.invoke('ink:restart'),
  openReleases: () => ipcRenderer.invoke('ink:open-releases'),
  onUpdate: (cb) => ipcRenderer.on('ink:update', (_e, info) => cb(info)),
});
