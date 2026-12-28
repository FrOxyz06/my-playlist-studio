'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const listen = (channel) => (callback) => { const run = (_event, value) => callback(value); ipcRenderer.on(channel, run); return () => ipcRenderer.removeListener(channel, run); };

contextBridge.exposeInMainWorld('desktop', Object.freeze({
  loadSession: call('session:load'), saveSession: call('session:save'), clearSession: call('session:clear'),
  loadAccounts: call('accounts:load'), saveAccounts: call('accounts:save'),
  setAppearance: call('chrome:appearance'), openExternal: call('open'), forget: call('data:forget'),
  youtube: call('youtube'), onYouTubeProgress: listen('youtube:progress'),
  updateStatus: call('updates:status'), checkForUpdates: call('updates:check'), onUpdatePrompt: listen('updates:prompt'), respondToUpdate: call('updates:respond'),
}));
