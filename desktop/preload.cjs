const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, payload) {
  const result = await ipcRenderer.invoke(channel, payload);
  if (result.error) throw new Error(result.error);
  return result.value;
}

contextBridge.exposeInMainWorld('studio', {
  wall: (action,value) => call('wall',{action,value}),
  updates: () => call('updates'),
  initial: () => call('initial'),
  connect: (data) => call('source:open', data),
  chooseDestination: () => call('destination:choose'),
  openDestination: () => call('destination:open'),
  library: () => call('library:list'),
  mark: (ids,changes) => call('library:mark',{ids,changes}),
  raw: id => call('photo:raw',id),
  edited: (id,bytes,format) => call('photo:edited',{id,bytes,format}),
  preview: (id, large) => call('photo:preview', { id, large }),
  exportPreview: (id) => call('photo:export-preview', id),
  reveal: (id) => call('photo:reveal', id),
  startImport: (ids) => call('import:start', ids),
  cancelImport: () => call('import:cancel'),
  onProgress: (handler) => ipcRenderer.on('import:update', (_event, data) => handler(data))
});
