const {contextBridge, ipcRenderer} = require('electron');

let owner = null, revision = 0;
contextBridge.exposeInMainWorld('postGame', Object.freeze({
  bootstrap: async () => {
    const before = revision;
    const snapshot = await ipcRenderer.invoke('postgame-bootstrap', true);
    if (revision === before) owner = snapshot.owner;
    return snapshot.report;
  },
  close: () => ipcRenderer.invoke('postgame-close', owner),
  openHistory: (gameId) => ipcRenderer.invoke('postgame-open-history', gameId),
  onUpdate: (handler) => {
    const listener = (_, report, next) => {
      if (!report?.presentationOnly) { revision++; owner = next; }
      handler(report);
    };
    ipcRenderer.on('postgame-update', listener);
    return () => ipcRenderer.removeListener('postgame-update', listener);
  },
  onReset: (handler) => {
    const listener = () => { revision++; owner = null; handler(); };
    ipcRenderer.on('postgame-reset', listener);
    return () => ipcRenderer.removeListener('postgame-reset', listener);
  },
  clear: () => ipcRenderer.invoke('postgame-reset', owner)
}));
