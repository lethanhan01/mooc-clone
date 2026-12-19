const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('gatewayApi', {
  isDesktop: true,
  request: (msgType, payload) => ipcRenderer.invoke('gateway:request', msgType, payload),
  onPush: (callback) => {
    const listener = (_ev, data) => callback(data)
    ipcRenderer.on('gateway:push', listener)
    return () => ipcRenderer.removeListener('gateway:push', listener)
  },
  readSessionFile: () => ipcRenderer.sendSync('exam-session:read'),
  writeSessionFile: (jsonText) => ipcRenderer.sendSync('exam-session:write', jsonText),
  deleteSessionFile: () => ipcRenderer.sendSync('exam-session:delete'),
})
