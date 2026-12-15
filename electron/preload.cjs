const { contextBridge, ipcRenderer } = require("electron");

// the same names eff1gy's console and emulator pickers already call
contextBridge.exposeInMainWorld("desktop", {
  platform: process.platform,
  read: (file) => ipcRenderer.invoke("file:read", file),
  scanEmulators: (extra) => ipcRenderer.invoke("emu:scan", extra),
  pickFolder: () => ipcRenderer.invoke("emu:folder"),
  linkFind: (hosts) => ipcRenderer.invoke("link:find", hosts),
  linkList: (host, port, code) => ipcRenderer.invoke("link:list", host, port, code),
  linkGet: (host, port, id, media, code) => ipcRenderer.invoke("link:get", host, port, id, media, code),
  linkPut: (host, port, id, media, data, code) => ipcRenderer.invoke("link:put", host, port, id, media, data, code),
});

contextBridge.exposeInMainWorld("bytte", {
  openSave: () => ipcRenderer.invoke("save:open"),
  writeSave: (file, data) => ipcRenderer.invoke("save:write", file, data),
  setDirty: (on) => ipcRenderer.send("app:dirty", !!on),
  tradeBegin: (entry) => ipcRenderer.invoke("trade:begin", entry),
  tradeEnd: () => ipcRenderer.invoke("trade:end"),
  tradeRecover: () => ipcRenderer.invoke("trade:recover"),
  tradeUndo: () => ipcRenderer.invoke("trade:undo"),
  tradeRedo: () => ipcRenderer.invoke("trade:redo"),
  tradeShelve: () => ipcRenderer.invoke("trade:shelve"),
  tradeMark: () => ipcRenderer.invoke("trade:mark"),
  getCloud: () => ipcRenderer.invoke("cloud:get"),
  setCloud: (number) => ipcRenderer.invoke("cloud:set", number),
  onUpdate: (fn) => ipcRenderer.on("update", (_e, info) => fn(info)),
  installUpdate: () => ipcRenderer.invoke("update:install"),
});
