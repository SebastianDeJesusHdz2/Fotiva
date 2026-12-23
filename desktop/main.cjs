const { app, BrowserWindow, dialog, ipcMain, shell, session, Menu } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { localList } = require('./sources.cjs');
const { connectCamera } = require('./camera-host.cjs');
const { inspectFile, readPreview, saveEntry } = require('./transfer.cjs');
const { assertOutsideCard, cameraUSB, unmountSony } = require('./usb-source.cjs');

const appId = 'org.fotiva.Fotiva';
const page = path.join(__dirname, 'index.html');
app.setName('Fotiva');
app.setDesktopName(appId + '.desktop');
if (process.platform === 'win32') app.setAppUserModelId(appId);

let mainWindow;
let state;
let stateFile;
let stateQueue = Promise.resolve();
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
    iso, shutter, aperture, importedAt } = entry;
  return { id, name, label, group, date, width, height, size, type, orientation, model,
    iso, shutter, aperture, importedAt };
}

async function loadState() {
  const root = app.getPath('userData');
  await fs.mkdir(root, { recursive: true });
  stateFile = path.join(root, 'biblioteca.json');
  try {
    const saved = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    if (saved.version !== 1 || !Array.isArray(saved.index)) {
      throw new Error('El formato del catálogo local no es compatible.');
    }
    return saved;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { version: 1, destination: path.join(app.getPath('pictures'), 'Importaciones de cámara'), index: [] };
}

function updateState(change) {
  const next = stateQueue.then(async () => {
    const data = change(state);
    const temp = stateFile + '.tmp';
    await fs.writeFile(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
    await fs.rename(temp, stateFile);
    state = data;
    return data;
  });
  stateQueue = next.catch(() => {});
  return next;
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
      await removeStaging(job.staging);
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
    if (kind === 'folder') {
      directory = await pickDirectory('Elige una tarjeta o una carpeta con fotos');
      if (!directory) return null;
    }
    let list;
    if (kind === 'sony' || kind === 'recipe') list = await connectCamera(kind, address, controller.signal);
    else if (kind === 'folder') list = await localList(directory, controller.signal);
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
  const candidates = state.index.filter((item) => item.root === root && item.hash === identity.hash && item.size === identity.size);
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

async function importItems(ids) {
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
    let job = active.jobs.get(root);
    if (!job) {
      const date = new Date();
      const prefix = 'Sesión ' + date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') +
        '-' + String(date.getDate()).padStart(2, '0') + ' ';
      const directory = await fs.mkdtemp(path.join(root, prefix));
      const staging = path.join(directory, '.parciales');
      await fs.mkdir(staging, { mode: 0o700 });
      usedStaging.add(staging);
      job = { directory, staging };
      active.jobs.set(root, job);
    }
    for (const [position, entry] of entries.entries()) {
      if (controller.signal.aborted) {
        result.cancelled = true;
        result.failed.push(...entries.slice(position).map((item) => item.id));
        break;
      }
      try {
        const item = await saveEntry({
          entry, staging: job.staging, sessionDir: job.directory, signal: controller.signal,
          progress: (bytes, size) => sendUpdate({ position: position + 1, total: entries.length, name: entry.name, bytes, size }),
          findDuplicate: (identity) => duplicate(root, identity)
        });
        if (item) {
          await updateState((current) => ({ ...current, index: [{ ...item, root }, ...current.index] }));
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
  bind('initial', () => ({ destination: state.destination }));
  bind('source:open', openSource);
  bind('destination:choose', async () => {
    if (importing) throw new Error('Espera a que termine la importación.');
    const destination = await pickDirectory('Elige dónde guardar las fotos');
    if (destination) {
      await assertOutsideCard(destination, active?.readOnlyRoot);
      await updateState((current) => ({ ...current, destination }));
    }
    return destination;
  });
  bind('destination:open', async () => {
    await assertOutsideCard(state.destination, active?.readOnlyRoot);
    await fs.mkdir(state.destination, { recursive: true });
    const error = await shell.openPath(state.destination);
    if (error) throw new Error(error);
  });
  bind('library:list', async () => {
    const photos = [];
    for (const entry of state.index) {
      const info = await fs.lstat(entry.file).catch(() => null);
      if (info?.isFile()) photos.push({ ...visible(entry), group: entry.id });
    }
    return photos;
  });
  bind('photo:reveal', (id) => {
    const entry = state.index.find((item) => item.id === id);
    if (entry) shell.showItemInFolder(entry.file);
  });
  bind('photo:preview', async ({ id, large }) => {
    const item = active?.items.get(id) || state.index.find((entry) => entry.id === id);
    if (!item) throw new Error('La foto ya no está disponible.');
    const result = await readPreview(item, Boolean(large), currentPreview.signal);
    return { bytes: new Uint8Array(result.bytes), orientation: result.orientation };
  });
  bind('photo:export-preview', async (id) => {
    const entry = active?.items.get(id) || state.index.find((item) => item.id === id);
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
