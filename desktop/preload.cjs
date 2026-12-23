const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, payload) {
  const result = await ipcRenderer.invoke(channel, payload);
  if (result.error) throw new Error(result.error);
  return result.value;
}

contextBridge.exposeInMainWorld('studio', {
  initial: () => call('initial'),
  connect: (data) => call('source:open', data),
  chooseDestination: () => call('destination:choose'),
  openDestination: () => call('destination:open'),
  library: () => call('library:list'),
  preview: (id, large) => call('photo:preview', { id, large }),
  exportPreview: (id) => call('photo:export-preview', id),
  reveal: (id) => call('photo:reveal', id),
  startImport: (ids) => call('import:start', ids),
  cancelImport: () => call('import:cancel'),
  onProgress: (handler) => ipcRenderer.on('import:update', (_event, data) => handler(data))
});
