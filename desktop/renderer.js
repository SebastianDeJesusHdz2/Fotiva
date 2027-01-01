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
  const folder = ['folder','card'].includes(value);
  $('address-wrap').open=value==='dlna';
  $('address').placeholder=value==='dlna'?'http://192.168.1.1:8080/control/…':'Detectar automáticamente';
  $('address-wrap').hidden = folder || value === 'usb';
  $('connect').textContent = folder ? 'Elegir carpeta' : 'Conectar cámara';
  const messages = {
    sony: 'En la α6000, elige Enviar a smartphone y conéctate a su red DIRECT. Recibe JPEG y los MP4 publicados. Para ARW y AVCHD, usa USB.',
    usb: 'Enciende la Sony y elige Almacenamiento masivo. Se buscarán fotos y vídeos en la tarjeta.',
    card: 'Elige la raíz de la unidad USB montada. Se explorarán DCIM, PRIVATE, MP_ROOT y otras carpetas de cámara.',
    folder: 'Elige una carpeta local o de red. Se incluirán las subcarpetas.',
    dlna: 'En la misma red, introduce la URL HTTP de control ContentDirectory del servidor DLNA de la cámara.',
    recipe: 'Con Recipe Lab activo, conecta la computadora a la red de la cámara. Solo aparecen los formatos publicados por el dispositivo.'
  };
  $('source-hint').textContent = messages[value];
}

function busy(flag) {
  state.busy = flag;
  for (const id of ['connect', 'source', 'address', 'destination-change', 'filter-jpg',
    'filter-video', 'select-all', 'select-none']) $(id).disabled = flag;
  $('filter-arw').disabled = flag || ($('incoming').hidden === false && !state.photos.some((photo) => photo.type === 'arw'));
  for (const checkbox of $('source-grid').querySelectorAll('input[type=checkbox]')) checkbox.disabled = flag;
  updateSelection();
}

function groupPhotos(photos) {
  const groups = new Map();
  for (const photo of photos) {
    const members = groups.get(photo.type==='video'?photo.id:photo.group) || [];
    // Two same-format entries with the same title can be separate exposures.
    if (members.some((item) => item.type === photo.type)) groups.set(photo.id, [photo]);
    else {
      members.push(photo);
      groups.set(photo.type==='video'?photo.id:photo.group, members);
    }
  }
  return [...groups.values()];
}

function visiblePhotos() {
  const types=new Set(['jpg','arw','video'].filter(type=>$('filter-'+type).checked));
  return state.photos.filter(photo=>types.has(photo.type));
}

let selectionBytes=0;
function updateSelection(delta) {
  if(delta===undefined) selectionBytes=state.photos.reduce((sum,p)=>sum+(state.selected.has(p.id)?p.size:0),0);
  else selectionBytes+=delta;
  const count = state.selected.size;
  $('selected-size').textContent=readableBytes(selectionBytes);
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
    if(entry.target.loadVideo) { entry.target.loadVideo(); continue; }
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
    }).catch(() => {
      if(target.isConnected && target.dataset.raw) target.textContent='RAW · Abrir para revelar';
    }).finally(() => {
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
  if(primary.type==='arw' && local) thumbnail.dataset.raw='1';
  if(primary.type==='video') thumbnail.textContent='▶  '+primary.label;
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
      updateSelection(checkbox.checked?photo.size:-photo.size);
    });
    const format = textElement('label', '', 'format-option');
    format.append(checkbox, document.createTextNode(details));
    info.append(format);
  }
  if(local) decorateCard(card,info,primary);
  card.append(thumbnail, info);
  if(primary.type==='video' && local){
    thumbnail.loadVideo=()=>{
    const video=document.createElement('video');
    video.preload='metadata';video.muted=true;video.src='fotiva://media/'+primary.id;
    video.onloadedmetadata=()=>{video.currentTime=Math.min(0.2,video.duration/2);};
    video.onseeked=()=>{
      if(!thumbnail.isConnected || !video.videoWidth)return;
      const c=document.createElement('canvas'); c.width=360; c.height=Math.min(540,360*video.videoHeight/video.videoWidth);
      c.getContext('2d').drawImage(video,0,0,c.width,c.height);
      thumbnail.replaceChildren(c,textElement('span','▶','play-badge'));
      video.removeAttribute('src');video.load();
    };
    };
  }
  observer.observe(thumbnail);
  return card;
}

function renderGrid(grid, more, photos, limit, local) {
  cleanPreviews(grid);
  const groups=local?photos:groupPhotos(photos);
  const from=Math.max(0,limit-72);
  grid.replaceChildren(...groups.slice(from,limit).map(group=>photoCard(local?[group]:group,local)));
  more.hidden=limit>=groups.length;
  more.textContent='Siguiente página →';
  const back=$(more.id+'-back');
  back.hidden=from===0;
}

function sourceGrid() {
  const photos = visiblePhotos();
  renderGrid($('source-grid'), $('source-more'), photos, state.sourceLimit, false);
  $('source-summary').textContent = photos.length + ' de ' + state.photos.length + ' archivos';
  updateSelection();
}

function renderLibrary() {
  const filtered=libraryItems();
  const count = filtered.length;
  $("library-empty").querySelector("h2").textContent=state.library.length?"Sin coincidencias":"Aún no hay archivos importados";
  if(state.libraryLimit-72>=count) state.libraryLimit=72;
  updateBatch();
  $('library-count').textContent = count === 1 ? '1 archivo importado' : count + ' archivos importados';
  $('library-empty').hidden = Boolean(count);
  renderGrid($('library-grid'), $('library-more'), filtered, state.libraryLimit, true);
}

async function chooseTab(tab) {
  if (state.tab !== tab) window.scrollTo(0, 0);
  state.tab = tab;
  for (const button of document.querySelectorAll('[data-tab]')) {
    if (button.dataset.tab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    $(button.dataset.tab).hidden = button.dataset.tab !== tab;
  }
  document.title = { importar: 'Importar fotos y vídeos', biblioteca: 'Biblioteca' }[tab];
  if (tab === 'biblioteca') {
    try { state.library = await ui.library(); renderLibrary(); }
    catch (error) { notice(error.message, true); }
  }
}

async function showViewer(photo, local) {
  const viewer = $('viewer');
  beginView(photo,local);
  const token = ++viewerToken;
  $('viewer-title').textContent = photo.name;
  $('viewer-detail').textContent = [
    photo.label, photo.type === 'arw' ? 'Vista previa RAW' : '',
    photo.width && photo.height ? photo.width + ' × ' + photo.height : '',
    readableBytes(photo.size), readableDate(photo.date), photo.model,
    photo.lens, photo.focal?photo.focal+' mm':'',photo.shutter?(photo.shutter<1?'1/'+Math.round(1/photo.shutter):photo.shutter)+' s':'',photo.iso ? 'ISO ' + photo.iso : '', photo.aperture ? 'ƒ/' + photo.aperture : ''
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
  if(photo.type==='video') {
    const video=document.createElement('video');
    video.controls=true;
    video.onerror=()=> $('message').textContent='Códec no compatible. El original se puede copiar.';
    if(local || !photo.remoteOnly) {
      video.src='fotiva://media/'+photo.id;
      $('viewer-image').replaceChildren(video);
    } else $('viewer-image').textContent='Importa el vídeo para verlo en la biblioteca.';
    return;
  }
  try {
    const { bytes, orientation } = await ui.preview(photo.id, true);
    if (viewerToken !== token || !viewer.open) return;
    if (viewerUrl) URL.revokeObjectURL(viewerUrl);
    viewerUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    showImage($('viewer-image'), viewerUrl, orientation);
    $('message').textContent='';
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
    $('source-name').textContent = result.camera;
    if (!result.photos.length) notice('La fuente está conectada. Todavía no hay fotos disponibles.');
  } catch (error) {
    notice(error.message + ((kind === 'folder' || kind === 'usb') ? '' : '\nComprueba el modo de transferencia y la red DIRECT.'), true);
  } finally {
    busy(false);
  }
});
for (const id of ['filter-jpg', 'filter-arw','filter-video']) $(id).addEventListener('change', () => {
  state.sourceLimit=72;
  const shown = new Set(visiblePhotos().map((photo) => photo.id));
  state.selected = new Set([...state.selected].filter((id) => shown.has(id)));
  sourceGrid();
});
$('select-all').addEventListener('click', () => {
  state.selected = new Set(visiblePhotos().map((photo) => photo.id));
  sourceGrid();
});
$('select-none').addEventListener('click', () => { state.selected.clear(); sourceGrid(); });
$('source-more').addEventListener('click', () => { state.sourceLimit += 72; sourceGrid(); $('incoming').scrollIntoView(); });
$('library-more').addEventListener('click', () => { state.libraryLimit += 72; renderLibrary(); window.scrollTo(0,0); });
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
    const result = await ui.startImport({ids:[...state.selected],byDate:$('by-date').checked,sessionName:$('session-name').value});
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
ui.onProgress(({ position, total, name, bytes, size, speed, left }) => {
  $('progress-label').textContent = position + ' / ' + total + ' · ' + name + (bytes ? ' · ' + readableBytes(bytes) : '');
  if(speed) $('progress-label').textContent+=' · '+readableBytes(speed)+'/s'+(left==null?'':' · '+left+' s restantes');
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
