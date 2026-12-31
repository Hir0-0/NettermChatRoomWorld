'use strict';

/**
 * Preload isolado do Electron para o Adão Web OS.
 * Expõe apenas metadados seguros e ações explícitas via contextBridge (sem expor APIs do Node).
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('adaoDesktop', {
  isDesktop: true,
  platform: process.platform,
  getRuntimeInfo: () => ipcRenderer.invoke('adao:get-runtime-info'),
  copyLanUrl: () => ipcRenderer.invoke('adao:copy-lan-url'),
  quitApp: () => ipcRenderer.invoke('adao:quit-app'),
});
