const { app, BrowserWindow, dialog, ipcMain, shell, session, Menu, nativeImage, protocol, net } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { localList } = require('./sources.cjs');
const { connectCamera } = require('./camera-host.cjs');
const { inspectFile, readPreview, saveEntry } = require('./transfer.cjs');
const { scanCard, assertOutsideCard, cameraUSB, unmountSony } = require('./usb-source.cjs');

const appId = 'org.fotiva.Fotiva';
const page = path.join(__dirname, 'index.html');
app.setName('Fotiva');
app.setDesktopName(appId + '.desktop');
if (process.platform === 'win32') app.setAppUserModelId(appId);

let mainWindow;
let state;
let catalog;
let thumbnails;
protocol.registerSchemesAsPrivileged([{ scheme: 'fotiva', privileges: { standard:true, secure:true, stream:true } }]);
let active;
let connecting;
let importing;
let currentPreview = new AbortController();
const usedStaging = new Set();
const ownedMounts = new Set();
let quitting = false;

function sendUpdate(data) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('import:update', data);
}

function visible(entry) {
  const { id, name, label, group, date, width, height, size, type, orientation, model,
    iso, shutter, aperture, importedAt, focal, lens, rating, favorite, album, tags, trash, sessionName } = entry;
  return { remoteOnly: !!entry.remote, id, name, label, group, date, width, height, size, type, orientation, model,
    iso, shutter, aperture, importedAt, focal, lens, rating, favorite, album, tags, trash, sessionName };
}

async function loadState() {
  const root = app.getPath('userData');
  await fs.mkdir(root, { recursive: true });
  thumbnails = path.join(root,'miniaturas');
  await fs.mkdir(thumbnails,{recursive:true});
  const {Catalogo} = require('./catalogo.cjs');
  catalog = new Catalogo(root);
  await catalog.migrate(root,path.join(app.getPath('pictures'),'Importaciones de cámara'));
  return { destination: catalog.get('destination') };
}

function media(id) { return active?.items.get(id) || catalog.find(id); }

async function cachedPreview(entry,large) {
  const signal = currentPreview.signal;
  if (large || !entry.hash || entry.type==='video') return readPreview(entry,large,signal);
  const target = path.join(thumbnails,entry.hash+'.jpg');
  const cached = await fs.readFile(target).catch(()=>null);
  if (cached) return {bytes:cached,orientation:entry.thumbOrientation};
  const result = await readPreview(entry,false,signal);
  const image = nativeImage.createFromBuffer(Buffer.from(result.bytes));
  if (!image.isEmpty()) {
    const {width,height} = image.getSize();
    const small = Math.max(width,height)>440 ? image.resize(width>height?{width:440}:{height:440}) : image;
    result.bytes = small.toJPEG(84);
    if (!result.orientation || result.orientation===1) await fs.writeFile(target,result.bytes,{flag:'wx'}).catch(()=>{});
  }
  return result;
}

function bind(channel, handler) {
  ipcMain.handle(channel, async (event, payload) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame?.url !== pathToFileURL(page).href) {
      throw new Error('Ventana no autorizada.');
    }
    try {
      return { value: await handler(payload) };
    } catch (error) {
      return { error: error.name === 'AbortError' ? 'Operación cancelada.' : error.message };
    }
  });
}

async function pickDirectory(title) {
  const result = await dialog.showOpenDialog(mainWindow, { title, properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : result.filePaths[0];
}

async function clearActive() {
  currentPreview.abort();
  currentPreview = new AbortController();
  if (active) {
    for (const job of active.jobs.values()) {
      if (!job.keep) await removeStaging(job.staging);
      usedStaging.delete(job.staging);
    }
  }
  active = undefined;
}

async function openSource(payload) {
  if (importing || connecting) throw new Error('Espera a que termine la operación en curso.');
  const { kind, address } = payload || {};
  const controller = new AbortController();
  connecting = controller;
  let directory;
  try {
    if (kind === 'folder' || kind === 'card') {
      directory = await pickDirectory('Elige una tarjeta o una carpeta con fotos');
      if (!directory) return null;
    }
    let list;
    if (kind === 'sony' || kind === 'recipe' || kind === 'dlna') list = await connectCamera(kind, address, controller.signal);
    else if (kind === 'card') list = await scanCard(directory, controller.signal);
    else if (kind === 'folder') {
      list = await localList(directory, controller.signal);
      const real=await fs.realpath(directory);
      const marker=real.split(path.sep).findIndex(part=>/^(DCIM|MP_ROOT|PRIVATE)$/i.test(part));
      if (marker>=0) list.readOnlyRoot=real.split(path.sep).slice(0,marker).join(path.sep)+path.sep;
      else if ((await fs.lstat(path.join(real,'DCIM')).catch(()=>null))?.isDirectory()) list.readOnlyRoot=real;
    }
    else if (kind === 'usb') list = await cameraUSB(controller.signal, ownedMounts);
    else throw new Error('Selecciona una fuente de fotos.');
    await clearActive();
    const entries = list.entries.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.name.localeCompare(b.name));
    const items = new Map(entries.map((entry) => {
      entry.id = randomUUID();
      return [entry.id, entry];
    }));
    active = { items, jobs: new Map(), readOnlyRoot: list.readOnlyRoot };
    return { camera: list.camera, address: list.address, photos: entries.map(visible) };
  } finally {
    connecting = undefined;
  }
}

async function duplicate(root, identity) {
  const candidates = catalog.matches(root,identity);
  for (const item of candidates) {
    try {
      const current = await inspectFile(item.file, item.type);
      if (current.hash === identity.hash) return true;
    } catch {
      // Moved, deleted, or replaced. Keep the new copy.
    }
  }
  return false;
}

async function importItems(payload) {
  const {ids,byDate,sessionName} = Array.isArray(payload) ? {ids:payload} : payload;
  const sessionLabel = String(sessionName||'').replace(/[^a-zA-ZáéíóúÁÉÍÓÚñÑ0-9 _-]/g,'').trim().slice(0,60);
  if (!active || connecting) throw new Error('Conecta una fuente de fotos primero.');
  if (importing) throw new Error('Ya hay una importación en curso.');
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100000) throw new Error('Selecciona las fotos que quieres importar.');
  const entries = [...new Set(ids)].map((id) => active.items.get(id)).filter(Boolean);
  if (!entries.length) throw new Error('Selecciona fotos de la fuente abierta.');
  const controller = new AbortController();
  importing = controller;
  const result = { copied: 0, skipped: 0, errors: [], failed: [], cancelled: false };
  try {
    await assertOutsideCard(state.destination, active.readOnlyRoot);
    await fs.mkdir(state.destination, { recursive: true });
    const root = await fs.realpath(state.destination);
    const start = Date.now();
    let transferred = 0;
    const totalSize = entries.reduce((n,e)=>n+e.size,0);
    const key = JSON.stringify([root,sessionLabel,!!byDate]);
    let job = active.jobs.get(key);
    if (!job) {
      const date = new Date();
      const prefix = (sessionLabel || 'Sesión') + ' ' + date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') +
        '-' + String(date.getDate()).padStart(2, '0') + ' ';
      const directory = await fs.mkdtemp(path.join(root, prefix));
      const staging = path.join(directory, '.parciales');
      await fs.mkdir(staging, { mode: 0o700 });
      usedStaging.add(staging);
      job = { directory, staging };
      active.jobs.set(key, job);
    }
    for (const [position, entry] of entries.entries()) {
      if (controller.signal.aborted) {
        result.cancelled = true;
        result.failed.push(...entries.slice(position).map((item) => item.id));
        break;
      }
      try {
        const space = await fs.statfs(root).catch(()=>null);
        if (entry.file && catalog.hasSize(root,entry.size)) {
          const original = await inspectFile(entry.file,entry.type);
          if (await duplicate(root,original)) {
            result.skipped++;
            transferred+=entry.size;
            continue;
          }
        }
        let required=entry.size;
        let sessionDir = job.directory;
        if (byDate && /^\d{4}-\d{2}/.test(entry.date)) {
          sessionDir = path.join(sessionDir,entry.date.slice(0,4),entry.date.slice(5,7));
          await fs.mkdir(sessionDir,{recursive:true});
        }
        const options = { ...entry, retry:true };
        let staging = job.staging;
        let resumeKey;
        if (entry.remote && entry.size) {
          resumeKey = 'part:'+createHash('sha256').update(JSON.stringify([root,entry.remote.href,entry.name,entry.size,entry.date])).digest('hex');
          const saved = JSON.parse(catalog.get(resumeKey)||'null');
          if (saved && path.dirname(path.dirname(saved.dir))===root && path.basename(saved.dir)==='.parciales' &&
              await fs.realpath(saved.dir).catch(()=>null)===saved.dir &&
              (await fs.lstat(path.join(saved.dir,saved.id+'.part')).catch(()=>null))?.isFile()) {
            staging=saved.dir;
            const partial=await fs.stat(path.join(staging,saved.id+'.part'));
            if (partial.size<required) required-=partial.size;
            options.id=saved.id;
            options.validator=saved.etag;
            options.ranges=true;
          }
          options.resume = etag=>{
            usedStaging.delete(staging);
            if (staging===job.staging) job.keep=true;
            catalog.set(resumeKey,JSON.stringify({dir:staging,id:options.id,etag}));
          };
        }
        if (space && space.bavail*space.bsize < required) throw new Error('Espacio insuficiente en el destino.');
        const item = await saveEntry({
          entry:options, staging, sessionDir, signal: controller.signal,
          progress: (bytes, size) => {
            const speed = (transferred+bytes)*1000/Math.max(1,Date.now()-start);
            sendUpdate({position:position+1,total:entries.length,name:entry.name,bytes,size,speed,
              left:speed && totalSize ? Math.max(0,Math.round((totalSize-transferred-bytes)/speed)):null});
          },
          findDuplicate: (identity) => duplicate(root, identity)
        });
        transferred += entry.size;
        if (resumeKey && catalog.get(resumeKey)) catalog.db.prepare('DELETE FROM config WHERE key=?').run(resumeKey);
        if (staging!==job.staging) await fs.rmdir(staging).catch(()=>{});
        if (job.keep && !(await fs.readdir(job.staging)).length) {
          job.keep=false;
          usedStaging.add(job.staging);
        }
        if (item) {
          catalog.put({...item,root,sessionName:path.basename(job.directory)});
          result.copied++;
        } else {
          result.skipped++;
        }
      } catch (error) {
        result.failed.push(entry.id);
        if (!controller.signal.aborted) result.errors.push(entry.name + ' · ' + error.message);
        if (controller.signal.aborted) result.cancelled = true;
      }
    }
    return result;
  } finally {
    importing = undefined;
  }
}

async function removeStaging(staging) {
  await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
  const directory = path.dirname(staging);
  await fs.rmdir(directory).catch(() => {});
}

function setupHandlers() {
  const {Fondos}=require('./fondos.cjs');
  const backgrounds=new Fondos(catalog,app.getPath('documents'),app.getPath('home'));
  bind('wall', async ({action,value})=>{
    if (!['initial','auto','next','show','hide','opacity','file','folder'].includes(action)) throw Error('Acción no válida.');
    if (action==='file' || action==='folder') {
      const folder=action==='folder';
      const selection=await dialog.showOpenDialog(mainWindow,{
        title:folder?'Carpeta de fondos':'Elegir fondo',
        properties:[folder?'openDirectory':'openFile'],
        filters:folder?[]:[{name:'Imágenes',extensions:['jpg','jpeg','png','webp']}]
      });
      if(selection.canceled) return null;
      return backgrounds.read(action,selection.filePaths[0]);
    }
    return backgrounds.read(action,value);
  });
  bind('updates', async ()=>{
    const result = await net.fetch('https://api.github.com/repos/SebastianDeJesusHdz2/Fotiva/releases/latest',
      { signal:AbortSignal.timeout(10000) });
    if (!result.ok) throw new Error('No se pudo consultar GitHub.');
    const {tag_name:tag}=await result.json();
    if (!/^v?\d+\.\d+\.\d+$/.test(tag)) throw new Error('Versión no reconocida.');
    const next=tag.replace(/^v/,'').split('.').map(Number), local=app.getVersion().split('.').map(Number);
    const diff=next.findIndex((n,i)=>n!==local[i]);
    if(diff>=0 && next[diff]>local[diff]) {
      const answer=await dialog.showMessageBox(mainWindow,{message:'Disponible '+tag,buttons:['Abrir descargas','Cancelar'],cancelId:1});
      if(answer.response===0) await shell.openExternal('https://github.com/SebastianDeJesusHdz2/Fotiva/releases/latest');
      return 'Versión disponible '+tag;
    }
    return 'Estás usando la versión '+app.getVersion();
  });
  bind('initial', () => ({ destination: state.destination }));
  bind('source:open', openSource);
  bind('destination:choose', async () => {
    if (importing) throw new Error('Espera a que termine la importación.');
    const destination = await pickDirectory('Elige dónde guardar las fotos');
    if (destination) {
      await assertOutsideCard(destination, active?.readOnlyRoot);
      catalog.set('destination',destination);
      state.destination=destination;
    }
    return destination;
  });
  bind('destination:open', async () => {
    await assertOutsideCard(state.destination, active?.readOnlyRoot);
    await fs.mkdir(state.destination, { recursive: true });
    const error = await shell.openPath(state.destination);
    if (error) throw new Error(error);
  });
  bind('library:list', () => catalog.all().map(entry=>({...visible(entry),group:entry.id})));
  bind('library:mark', ({ids,changes})=>{
    const fields = {};
    for (const key of ['favorite','trash']) if (typeof changes[key]==='boolean') fields[key]=changes[key];
    for (const key of ['album','tags']) if (typeof changes[key]==='string') fields[key]=changes[key].trim().slice(0,160);
    if (Number.isInteger(changes.rating) && changes.rating>=0 && changes.rating<=5) fields.rating=changes.rating;
    catalog.db.exec('BEGIN');
    try {
      for (const id of ids) { const entry=catalog.find(id); if(entry) catalog.put({...entry,...fields}); }
      catalog.db.exec('COMMIT');
    } catch(e) {catalog.db.exec('ROLLBACK');throw e;}
    return fields;
  });
  bind('photo:raw', async id=>{
    const entry=media(id);
    if (!entry?.file || entry.type!=='arw' || entry.size>200*1024*1024) throw new Error('Importa el RAW para revelarlo.');
    const stat=await fs.lstat(entry.file);
    if (!stat.isFile() || stat.size!==entry.size) throw new Error('El original cambió.');
    return new Uint8Array(await fs.readFile(entry.file));
  });
  bind('photo:edited',async ({id,bytes,format})=>{
    const item=catalog.find(id);
    if (!item || !['jpg','png','webp'].includes(format) || !(bytes instanceof Uint8Array) || bytes.length>256*1024*1024) throw new Error('Exportación no válida.');
    const out=await dialog.showSaveDialog(mainWindow,{defaultPath:path.join(state.destination,path.parse(item.name).name+'-editada.'+format)});
    if (out.canceled) return false;
    await assertOutsideCard(out.filePath,active?.readOnlyRoot);
    const target = out.filePath.toLowerCase().endsWith('.'+format) ? out.filePath : out.filePath+'.'+format;
    const temporary=path.join(path.dirname(target),'.fotiva-'+randomUUID()+'.tmp');
    try {
      await fs.writeFile(temporary,bytes,{flag:'wx'});
      await fs.copyFile(temporary,target,fs.constants.COPYFILE_EXCL);
    } finally { await fs.rm(temporary,{force:true}); }
    return true;
  });
  bind('photo:reveal', (id) => {
    const entry = catalog.find(id);
    if (entry) shell.showItemInFolder(entry.file);
  });
  bind('photo:preview', async ({ id, large }) => {
    const item = active?.items.get(id) || catalog.find(id);
    if (!item) throw new Error('La foto ya no está disponible.');
    const result = await cachedPreview(item, Boolean(large));
    return { bytes: new Uint8Array(result.bytes), orientation: result.orientation };
  });
  bind('photo:export-preview', async (id) => {
    const entry = active?.items.get(id) || catalog.find(id);
    if (!entry) throw new Error('La foto ya no está disponible.');
    const result = await dialog.showSaveDialog(mainWindow, { title: 'Guardar copia JPEG de la vista',
      defaultPath: path.join(state.destination, path.parse(entry.name).name + '-vista.jpg'),
      filters: [{ name: 'JPEG', extensions: ['jpg', 'jpeg'] }] });
    if (result.canceled || !result.filePath) return false;
    const targetExists = await fs.lstat(result.filePath).then(() => true, (error) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    if (targetExists || !/\.jpe?g$/i.test(result.filePath)) {
      throw new Error('Elige un nombre JPEG que aún no exista.');
    }
    await assertOutsideCard(result.filePath, active?.readOnlyRoot);
    const preview = await readPreview(entry, true, currentPreview.signal);
    const temporary = path.join(path.dirname(result.filePath), '.fotiva-' + randomUUID() + '.tmp');
    try {
      await fs.writeFile(temporary, preview.bytes, { flag: 'wx' });
      try {
        await fs.link(temporary, result.filePath);
      } catch (error) {
        if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) throw error;
        await fs.copyFile(temporary, result.filePath, fs.constants.COPYFILE_EXCL);
      }
    } finally {
      await fs.rm(temporary, { force: true });
    }
    return true;
  });
  bind('import:start', importItems);
  bind('import:cancel', () => importing?.abort());

}

function createWindow() {
  mainWindow = new BrowserWindow({
    title: 'Importar fotos', width: 1160, height: 770, minWidth: 730, minHeight: 560,
    backgroundColor: '#141615',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  return mainWindow.loadFile(page);
}

async function startup() {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  Menu.setApplicationMenu(null);
  state = await loadState();
  protocol.handle('fotiva', async request=>{
    const entry=media(new URL(request.url).pathname.slice(1));
    if (!entry?.file || entry.type!=='video' || !(await fs.lstat(entry.file).catch(()=>null))?.isFile()) return new Response(null,{status:404});
    return net.fetch(pathToFileURL(entry.file).href,{headers:request.headers});
  });
  setupHandlers();
  await createWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
  app.whenReady().then(startup).catch((error) => {
    dialog.showErrorBox('No se pudo abrir la biblioteca', error.message);
    app.exit(1);
  });
}

app.on('window-all-closed', () => app.quit());
app.on('before-quit', (event) => {
  if (quitting) return;
  if (importing || connecting) {
    event.preventDefault();
    importing?.abort();
    connecting?.abort();
    const timer = setInterval(() => {
      if (importing || connecting) return;
      clearInterval(timer);
      app.quit();
    }, 100);
    timer.unref();
    return;
  }
  if (!usedStaging.size && !ownedMounts.size) return;
  event.preventDefault();
  quitting = true;
  currentPreview.abort();
  Promise.all([...usedStaging].map(removeStaging))
    .then(() => Promise.all([...ownedMounts].map(unmountSony)))
    .finally(() => app.quit());
});
