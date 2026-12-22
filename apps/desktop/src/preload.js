// Preload script of the main window (sandboxed, so only `electron` can be required here).
// It is the only bridge between the web app and the main process: the renderer gets no
// Node.js and no generic ipcRenderer, just these functions.
// @see apps/desktop/src/electron-app/ipc.js for the main-process side.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cncjsDesktop', Object.freeze({
  // Returns the content of cnc.json as a JSON string
  readUserConfig: () => ipcRenderer.invoke('read-user-config'),
  // Saves a JSON string to cnc.json
  writeUserConfig: (content) => ipcRenderer.invoke('write-user-config', content),
}));
