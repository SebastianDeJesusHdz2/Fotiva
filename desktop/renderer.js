'use strict';

const ui = window.studio;
const $ = (id) => document.getElementById(id);
const state = {
  photos: [], library: [], selected: new Set(),
  sourceLimit: 72, libraryLimit: 72, busy: false, tab: 'importar'
};
let statusTimer;
let viewerToken = 0;
let viewerUrl;
const formats = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 });

function notice(message, error = false, permanent = false) {
  clearTimeout(statusTimer);
  const box = $('status');
  box.textContent = message;
  box.classList.toggle('error', error);
  box.hidden = !message;
  if (message && !permanent) statusTimer = setTimeout(() => { box.hidden = true; }, error ? 11000 : 5500);
}

function readableBytes(bytes) {
  if (!bytes) return '';
  if (bytes >= 1024 * 1024) return formats.format(bytes / 1024 ** 2) + ' MB';
  if (bytes >= 1024) return formats.format(bytes / 1024) + ' KB';
  return bytes + ' B';
}

function readableDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('es-MX', {
    dateStyle: 'medium', timeStyle: 'short'
  }).format(date);
}

function textElement(tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function destination(value) {
  $('destination').textContent = value;
  $('destination').title = value;
}

function sourceHint() {
  const value = $('source').value;
  const folder = value === 'folder';
  $('address-wrap').hidden = folder || value === 'usb';
  $('connect').textContent = folder ? 'Elegir carpeta' : 'Conectar cámara';
  const messages = {
    sony: 'En la cámara, abre Inalámbrico → Enviar a smartphone → Selecc. en smartphone. Conecta la computadora a la red DIRECT que aparece en pantalla. Este modo recibe JPEG, incluida la conversión de los RAW que ofrezca la cámara.',
    usb: 'Conecta la Sony α6000 por USB, enciéndela y elige Almacenam. masivo en Conexión USB. Se copiarán los JPEG y ARW que selecciones.',
    folder: 'Abre DCIM de una tarjeta o una carpeta que ya reciba fotos, por ejemplo mediante PlayMemories Home. Puedes importar los JPEG y ARW que estén allí.',
    recipe: 'Con Recipe Lab disponible en tu cámara, abre su modo de transferencia y conecta la computadora a la red DIRECT que aparece en pantalla. Esta fuente ofrece JPEG y ARW de la tarjeta.'
  };
  $('source-hint').textContent = messages[value];
}

function busy(flag) {
  state.busy = flag;
  for (const id of ['connect', 'source', 'address', 'destination-change', 'filter-jpg',
    'select-all', 'select-none']) $(id).disabled = flag;
  $('filter-arw').disabled = flag || ($('incoming').hidden === false && !state.photos.some((photo) => photo.type === 'arw'));
  for (const checkbox of $('source-grid').querySelectorAll('input[type=checkbox]')) checkbox.disabled = flag;
  updateSelection();
}

function groupPhotos(photos) {
  const groups = new Map();
  for (const photo of photos) {
    const members = groups.get(photo.group) || [];
    // Two same-format entries with the same title can be separate exposures.
    if (members.some((item) => item.type === photo.type)) groups.set(photo.id, [photo]);
    else {
      members.push(photo);
      groups.set(photo.group, members);
    }
  }
  return [...groups.values()];
}

function visiblePhotos() {
  return state.photos.filter((photo) => $(photo.type === 'jpg' ? 'filter-jpg' : 'filter-arw').checked);
}

function updateSelection() {
  const count = state.selected.size;
  $('import-start').disabled = state.busy || !count;
  $('import-start').textContent = count ? 'Importar (' + count + ')' : 'Importar selección';
}

const pendingPreviews = [];
const previewUrls = new Map();
let rendering = 0;
const observer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    observer.unobserve(entry.target);
    pendingPreviews.push(entry.target);
  }
  runPreviews();
}, { rootMargin: '90px' });

function showImage(target, source, orientation) {
  const image = new Image();
  image.alt = '';
  image.src = source;
  if (orientation >= 2 && orientation <= 8) image.className = 'orient-' + orientation;
  target.replaceChildren(image);
}

function cleanPreviews(grid) {
  for (const button of grid.querySelectorAll('.photo-preview')) {
    observer.unobserve(button);
    if (previewUrls.has(button)) {
      URL.revokeObjectURL(previewUrls.get(button));
      previewUrls.delete(button);
    }
  }
}

function runPreviews() {
  while (rendering < 4 && pendingPreviews.length) {
    const target = pendingPreviews.shift();
    if (!target.isConnected) continue;
    rendering++;
    ui.preview(target.dataset.id, false).then(({ bytes, orientation }) => {
      if (!target.isConnected) return;
      const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
      previewUrls.set(target, url);
      showImage(target, url, orientation);
    }).catch(() => {}).finally(() => {
      rendering--;
      runPreviews();
    });
  }
}

function photoCard(group, local) {
  const primary = group.find((photo) => photo.type === 'jpg') || group[0];
  const card = document.createElement('article');
  card.className = 'photo-card';
  const thumbnail = textElement('button', 'Vista previa', 'photo-preview');
  thumbnail.type = 'button';
  thumbnail.dataset.id = primary.id;
  thumbnail.setAttribute('aria-label', 'Ver ' + primary.name);
  thumbnail.addEventListener('click', () => showViewer(primary, local));
  const info = document.createElement('div');
  info.className = 'photo-info';
  const title = textElement('strong', primary.name.replace(/\.(jpe?g|arw)$/i, ''));
  title.title = primary.name;
  info.append(title);
  for (const photo of group) {
    const details = [photo.label, readableBytes(photo.size)].filter(Boolean).join(' · ');
    if (local) {
      info.append(textElement('span', details, 'file-info'));
      continue;
    }
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.dataset.photo = photo.id;
    checkbox.checked = state.selected.has(photo.id);
    checkbox.disabled = state.busy;
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) state.selected.add(photo.id);
      else state.selected.delete(photo.id);
      updateSelection();
    });
    const format = textElement('label', '', 'format-option');
    format.append(checkbox, document.createTextNode(details));
    info.append(format);
  }
  card.append(thumbnail, info);
  observer.observe(thumbnail);
  return card;
}

function renderGrid(grid, more, photos, limit, local) {
  cleanPreviews(grid);
  const groups = groupPhotos(photos);
  grid.replaceChildren(...groups.slice(0, limit).map((group) => photoCard(group, local)));
  more.hidden = limit >= groups.length;
}

function sourceGrid() {
  const photos = visiblePhotos();
  renderGrid($('source-grid'), $('source-more'), photos, state.sourceLimit, false);
  $('source-summary').textContent = photos.length + ' de ' + state.photos.length + ' archivos';
  updateSelection();
}

function renderLibrary() {
  const count = state.library.length;
  $('library-count').textContent = count === 1 ? '1 archivo importado' : count + ' archivos importados';
  $('library-empty').hidden = Boolean(count);
  renderGrid($('library-grid'), $('library-more'), state.library, state.libraryLimit, true);
}

async function chooseTab(tab) {
  if (state.tab !== tab) window.scrollTo(0, 0);
  state.tab = tab;
  for (const button of document.querySelectorAll('[data-tab]')) {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    $(button.dataset.tab).hidden = button.dataset.tab !== tab;
  }
  document.title = { importar: 'Importar fotos', biblioteca: 'Biblioteca' }[tab];
  if (tab === 'biblioteca') {
    try { state.library = await ui.library(); renderLibrary(); }
    catch (error) { notice(error.message, true); }
  }
}

async function showViewer(photo, local) {
  const viewer = $('viewer');
  const token = ++viewerToken;
  $('viewer-title').textContent = photo.name;
  $('viewer-detail').textContent = [
    photo.label, photo.type === 'arw' ? 'Vista JPEG incrustada' : '',
    photo.width && photo.height ? photo.width + ' × ' + photo.height : '',
    readableBytes(photo.size), readableDate(photo.date), photo.model,
    photo.iso ? 'ISO ' + photo.iso : '', photo.aperture ? 'ƒ/' + photo.aperture : ''
  ].filter(Boolean).join(' · ');
  $('viewer-image').replaceChildren(textElement('span', 'Cargando vista…'));
  $('export-preview').disabled = true;
  $('export-preview').onclick = async () => {
    $('export-preview').disabled = true;
    try {
      if (await ui.exportPreview(photo.id)) notice('Vista JPEG guardada.');
    } catch (error) {
      notice(error.message, true);
    } finally {
      if (viewerToken === token) $('export-preview').disabled = false;
    }
  };
  $('reveal').hidden = !local;
  $('reveal').onclick = () => ui.reveal(photo.id).catch((error) => notice(error.message, true));
  if (!viewer.open) viewer.showModal();
  try {
    const { bytes, orientation } = await ui.preview(photo.id, true);
    if (viewerToken !== token || !viewer.open) return;
    if (viewerUrl) URL.revokeObjectURL(viewerUrl);
    viewerUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    showImage($('viewer-image'), viewerUrl, orientation);
    $('export-preview').disabled = false;
  } catch (error) {
    if (viewerToken === token && viewer.open) $('viewer-image').replaceChildren(textElement('span', error.message));
  }
}

ui.initial().then((values) => {
  destination(values.destination);
  sourceHint();
}).catch((error) => notice(error.message, true, true));

$('source').addEventListener('change', sourceHint);
$('connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (state.busy) return;
  busy(true);
  notice('');
  const kind = $('source').value;
  try {
    const result = await ui.connect({ kind, address: $('address').value });
    if (!result) return;
    state.photos = result.photos;
    state.selected.clear();
    state.sourceLimit = 72;
    $('connection-state').textContent = result.camera;
    $('connection-state').title = result.address || result.camera;
    $('connection-state').classList.add('online');
    $('incoming').hidden = false;
    sourceGrid();
    if (!result.photos.length) notice('La fuente está conectada. Todavía no hay fotos disponibles.');
  } catch (error) {
    notice(error.message + ((kind === 'folder' || kind === 'usb') ? '' : '\nComprueba el modo de transferencia y la red DIRECT.'), true);
  } finally {
    busy(false);
  }
});
for (const id of ['filter-jpg', 'filter-arw']) $(id).addEventListener('change', () => {
  const shown = new Set(visiblePhotos().map((photo) => photo.id));
  state.selected = new Set([...state.selected].filter((id) => shown.has(id)));
  sourceGrid();
});
$('select-all').addEventListener('click', () => {
  state.selected = new Set(visiblePhotos().map((photo) => photo.id));
  sourceGrid();
});
$('select-none').addEventListener('click', () => { state.selected.clear(); sourceGrid(); });
$('source-more').addEventListener('click', () => { state.sourceLimit += 72; sourceGrid(); });
$('library-more').addEventListener('click', () => { state.libraryLimit += 72; renderLibrary(); });
$('destination-change').addEventListener('click', async () => {
  try { const value = await ui.chooseDestination(); if (value) destination(value); }
  catch (error) { notice(error.message, true); }
});
$('destination-open').addEventListener('click', () => ui.openDestination().catch((error) => notice(error.message, true)));

$('import-start').addEventListener('click', async () => {
  busy(true);
  $('progress-wrap').hidden = false;
  $('progress-label').textContent = 'Preparando importación…';
  sourceGrid();
  notice('');
  try {
    const result = await ui.startImport([...state.selected]);
    state.selected = new Set(result.failed);
    const headline = [result.cancelled ? 'Importación cancelada' : '',
      result.copied + ' nuevos', result.skipped + ' duplicados', result.errors.length + ' errores'].filter(Boolean).join(' · ');
    notice([headline, ...result.errors.slice(0, 8)].join('\n'), Boolean(result.errors.length), Boolean(result.errors.length));
    if (state.tab === 'biblioteca') await chooseTab('biblioteca');
  } catch (error) {
    notice(error.message, true);
  } finally {
    $('progress-wrap').hidden = true;
    busy(false);
    sourceGrid();
  }
});
$('import-cancel').addEventListener('click', () => ui.cancelImport().catch((error) => notice(error.message, true)));
ui.onProgress(({ position, total, name, bytes, size }) => {
  $('progress-label').textContent = position + ' / ' + total + ' · ' + name + (bytes ? ' · ' + readableBytes(bytes) : '');
  const progress = $('progress');
  progress.max = total;
  if (size) progress.value = position - 1 + Math.min(1, bytes / size);
  else progress.removeAttribute('value');
});

for (const button of document.querySelectorAll('[data-tab]')) {
  button.addEventListener('click', () => chooseTab(button.dataset.tab));
}
$('go-import').addEventListener('click', () => chooseTab('importar'));
$('viewer').addEventListener('close', () => {
  viewerToken++;
  if (viewerUrl) URL.revokeObjectURL(viewerUrl);
  viewerUrl = undefined;
  $('viewer-image').replaceChildren();
});
