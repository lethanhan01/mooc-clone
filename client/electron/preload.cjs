const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('gatewayApi', {
  isDesktop: true,
  request: (msgType, payload) => ipcRenderer.invoke('gateway:request', msgType, payload),
  configureServer: (host, port) => ipcRenderer.invoke('gateway:config', host, port),
  getStatus: () => ipcRenderer.invoke('gateway:status'),
  onPush: (callback) => {
    const listener = (_ev, data) => callback(data)
    ipcRenderer.on('gateway:push', listener)
    return () => ipcRenderer.removeListener('gateway:push', listener)
  },
})
