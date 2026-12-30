'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const listen = (channel) => (callback) => { const run = (_event, value) => callback(value); ipcRenderer.on(channel, run); return () => ipcRenderer.removeListener(channel, run); };

contextBridge.exposeInMainWorld('desktop', Object.freeze({
  spotify: call('spotify'), onSpotifyReturn: listen('spotify:returned'),
  setAppearance: call('chrome:appearance'), openExternal: call('open'), openWebsite: call('open:website'), forget: call('data:forget'),
  youtube: call('youtube'), onYouTubeProgress: listen('youtube:progress'),
  close: call('window:close'), onClosing: listen('closing'), saved: call('closing:saved'),
  updateStatus: call('updates:status'), checkForUpdates: call('updates:check'), onUpdatePrompt: listen('updates:prompt'), respondToUpdate: call('updates:respond'),
}));
