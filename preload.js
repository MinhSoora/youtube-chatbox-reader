// Cầu nối an toàn giữa cửa sổ chính (launcher) và main process
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  fetchChatbox: (payload) => ipcRenderer.invoke('fetch-chatbox', payload),
  closeAllPopups: () => ipcRenderer.invoke('close-all-popups'),
  getPopupCount: () => ipcRenderer.invoke('get-popup-count'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (s) => ipcRenderer.invoke('save-settings', s),
  openCustomCss: () => ipcRenderer.invoke('open-custom-css'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  showAbout: () => ipcRenderer.invoke('show-about'),
  getAppInfo: () => ipcRenderer.invoke('get-app-info'),
  onPopupCount: (callback) => {
    ipcRenderer.on('popup-count', (_event, count) => callback(count));
  },
  onSettingsChanged: (callback) => {
    ipcRenderer.on('settings-changed', (_event, s) => callback(s));
  }
});
