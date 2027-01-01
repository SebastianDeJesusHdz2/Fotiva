const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { isIPv4 } = require('node:net');
const { SaxesParser } = require('saxes');

const pictureTypes = /\.(jpe?g|arw|nef|cr2|cr3|dng|raf|rw2|orf|srw|pef|mp4|mov|m4v|mts|m2ts|avi|mxf|mpg|mpeg|mkv|webm)$/i;
function mediaType(name) {
  if (/\.jpe?g$/i.test(name)) return 'jpg';
  return /\.(mp4|mov|m4v|mts|m2ts|avi|mxf|mpg|mpeg|mkv|webm)$/i.test(name) ? 'video' : 'arw';
}
function labelFor(name) {
  const ext = path.extname(name).slice(1).toUpperCase();
  return mediaType(name) === 'jpg' ? 'JPEG original' : (mediaType(name) === 'video' ? 'Vídeo ' : 'RAW ') + ext;
}


function request(url, options = {}) {
  const { signal, method = 'GET', headers = {}, body } = options;
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, signal, agent: false, headers: {
      'Accept-Encoding': 'identity',
      Connection: 'close',
      ...headers
    } }, (response) => {
      if (![200, 206].includes(response.statusCode)) {
        response.destroy();
        const error = new Error('La cámara respondió HTTP ' + response.statusCode + '.');
        error.status = response.statusCode;
        reject(error);
        return;
      }
      resolve(response);
    });
    req.setTimeout(12000, () => req.destroy(new Error('Se agotó el tiempo de respuesta de la cámara.')));
    req.on('error', reject);
    req.end(body);
  });
}

async function collect(stream, limit) {
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > limit) throw new Error('La respuesta supera el tamaño permitido.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } catch (error) {
    stream.destroy();
    throw error;
  }
}

function cameraUrl(address, port) {
  const ip = String(address || '192.168.122.1').trim();
  const fields = ip.split('.').map(Number);
  const privateNet = fields[0] === 10 ||
    (fields[0] === 172 && fields[1] >= 16 && fields[1] <= 31) ||
    (fields[0] === 192 && fields[1] === 168);
  if (!isIPv4(ip) || !privateNet) throw new Error('Escribe la dirección IPv4 local que muestra la cámara.');
  return new URL('http://' + ip + ':' + port);
}

function number(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

function parseXml(text) {
  const root = { name: '', attrs: {}, text: '', children: [] };
  const stack = [root];
  const parser = new SaxesParser({ xmlns: false });
  parser.on('doctype', () => { throw new Error('El XML de la cámara incluye una declaración no admitida.'); });
  parser.on('opentag', (tag) => {
    if (stack.length > 64) throw new Error('La respuesta XML es demasiado profunda.');
    const node = { name: tag.name.split(':').pop(), attrs: tag.attributes, text: '', children: [] };
    stack.at(-1).children.push(node);
    stack.push(node);
  });
  parser.on('closetag', () => stack.pop());
  const addText = (value) => { stack.at(-1).text += value; };
  parser.on('text', addText);
  parser.on('cdata', addText);
  parser.write(text).close();
  return root.children[0];
}

function child(node, name) {
  return node?.children.find((item) => item.name === name);
}

function xmlValue(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function pictureName(value) {
  return String(value).split(/[\\/]/).at(-1).replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
}

function dimensions(value) {
  const match = /^(\d+)\s*x\s*(\d+)$/i.exec(value || '');
  return match ? [number(match[1]), number(match[2])] : [];
}

function resolution(resource) {
  return (resource.width || 0) * (resource.height || 0);
}

function sonyItem(node, base, group) {
  const title = child(node, 'title')?.text.trim();
  if (!title) return null;
  const resources = node.children.filter((item) => item.name === 'res').flatMap(({ text, attrs }) => {
    text = text.trim();
    const mime = (attrs.protocolInfo || '').split(':')[2]?.toLowerCase() || '';
    const video = mime.startsWith('video/') || (mime === 'application/octet-stream' && pictureTypes.test(title) && mediaType(title) === 'video');
    if (!text || (!video && mime !== 'image/jpeg')) return [];
    let url;
    try { url = new URL(text, base); } catch { return []; }
    if (url.protocol !== 'http:' || url.hostname !== base.hostname || url.username || url.password) return [];
    const [width, height] = dimensions(attrs.resolution);
    return [{ url, width, height, video, mime, size: number(attrs.size),
      reduced: /JPEG_(?:TN|SM|MED)(?:\W|$)/i.test(attrs.protocolInfo),
      thumbnail: /JPEG_(?:TN|SM)(?:\W|$)/i.test(attrs.protocolInfo) }];
  });
  if (!resources.length) return null;
  resources.sort((a, b) => Number(b.video) - Number(a.video) || Number(a.reduced) - Number(b.reduced) ||
    Number(Boolean(b.size)) - Number(Boolean(a.size)) || resolution(b) - resolution(a) || b.size - a.size);
  const best = resources[0];
  const thumbnail = resources.filter((item) => item.thumbnail).sort((a, b) => resolution(b) - resolution(a))[0];
  const movie = pictureTypes.test(title) && mediaType(title) === 'video';
  if (best.video) {
    const extensions = { 'video/mp4': '.MP4', 'video/quicktime': '.MOV', 'video/mp2t': '.MTS',
      'video/vnd.dlna.mpeg-tts': '.MTS', 'video/mpeg': '.MPG', 'video/x-msvideo': '.AVI',
      'video/x-matroska': '.MKV', 'video/webm': '.WEBM' };
    const ext = path.extname(best.url.pathname);
    const suffix = pictureTypes.test(ext) && mediaType(ext) === 'video' ? ext : extensions[best.mime];
    if (!movie && !suffix) return null;
    const name = pictureName(movie ? title : title + suffix);
    return { name, type: 'video', label: labelFor(name), group: group + '/' + name,
      date: child(node,'date')?.text.trim() || '', size: best.size, width: best.width, height: best.height,
      remote: best.url, thumb: resources.find(item => !item.video)?.url };
  }
  if (movie || /videoItem/i.test(child(node, 'class')?.text || '')) return null;
  const raw = /\.arw$/i.test(title) || node.children.some((item) =>
    /ARW|RAW/i.test(item.name) && /^(1|true|arw|raw)$/i.test(item.text.trim()));
  const name = pictureName(title.replace(/\.(arw|jpeg|jpg)$/i, '') + '.JPG');
  return {
    name, group: group + '/' + name.replace(/\.jpg$/i, '').toLowerCase(),
    type: 'jpg', label: raw ? 'JPEG convertido' : best.reduced ? 'JPEG reducido' : 'JPEG de la cámara',
    date: child(node, 'date')?.text.trim() || '',
    size: best.size, width: best.width, height: best.height,
    remote: best.url, thumb: thumbnail?.url
  };
}

async function sonyList(base, signal, generic = false) {
  const endpoint = generic ? base : new URL('/upnp/control/ContentDirectory', base);
  const namespace = 'urn:schemas-upnp-org:service:ContentDirectory:1';
  const seen = new Set();
  const entries = [];
  async function browse(id, group, depth) {
    if (seen.has(id)) return;
    if (depth > 24 || seen.size >= 4096) throw new Error('Hay demasiadas carpetas en el catálogo de la cámara.');
    seen.add(id);
    let offset = 0;
    while (true) {
      const message = '<?xml version="1.0"?>' +
        '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
        '<s:Body><u:Browse xmlns:u="' + namespace + '">' +
        '<ObjectID>' + xmlValue(id) + '</ObjectID><BrowseFlag>BrowseDirectChildren</BrowseFlag><Filter>*</Filter>' +
        '<StartingIndex>' + offset + '</StartingIndex><RequestedCount>256</RequestedCount><SortCriteria></SortCriteria>' +
        '</u:Browse></s:Body></s:Envelope>';
      const response = await request(endpoint, { signal, method: 'POST', body: message,
        headers: { SOAPACTION: '"' + namespace + '#Browse"',
          'Content-Type': 'text/xml; charset=utf-8', 'Content-Length': Buffer.byteLength(message) } });
      const envelope = parseXml((await collect(response, 12 * 1024 * 1024)).toString('utf8'));
      const result = child(child(envelope, 'Body'), 'BrowseResponse');
      const didl = child(result, 'Result')?.text.trim();
      if (!result || didl === undefined) throw new Error('La cámara respondió con un catálogo no reconocido.');
      const elements = didl ? parseXml(didl).children : [];
      for (const element of elements) {
        if (element.name === 'container' && element.attrs.id) {
          await browse(element.attrs.id, group + '/' + element.attrs.id, depth + 1);
        }
        if (element.name === 'item') {
          const entry = sonyItem(element, base, group);
          if (entry) entries.push(entry);
        }
      }
      const returned = number(child(result, 'NumberReturned')?.text);
      offset += returned;
      if (!returned || offset >= number(child(result, 'TotalMatches')?.text)) break;
      if (offset >= 100000) throw new Error('El catálogo supera las 100 000 entradas.');
    }
  }
  if (generic) {
    await browse('0', 'DLNA', 0);
    return { camera: 'Cámara DLNA', entries };
  }
  let photoError;
  try { await browse('PhotoRoot', 'Sony', 0); }
  catch (error) {
    signal?.throwIfAborted();
    if (error.status!==500 && error.status!==404 && !error.message.includes('catálogo no reconocido')) throw error;
    photoError=error;
  }
  const start = entries.length;
  if (!entries.some(item => item.type === 'video')) {
    for (const root of ['VideoRoot', 'MovieRoot']) {
      try { await browse(root, 'Sony', 0); } catch { signal?.throwIfAborted(); }
      if (entries.slice(start).some(item => item.type === 'video')) break;
    }
  }
  if (!entries.length && photoError) throw photoError;
  const unique = new Map();
  for (const [i, item] of entries.entries()) {
    if (i < start || item.type === 'video') unique.set(item.remote.href, item);
  }
  return { camera: 'Sony α6000', entries: [...unique.values()] };
}

async function recipeLabList(base, signal) {
  async function getJson(route, limit) {
    return JSON.parse((await collect(await request(new URL(route, base), { signal }), limit)).toString('utf8'));
  }
  const info = await getJson('/api/info', 64 * 1024);
  if (info.app !== 'recipe-lab' || ![6, 7].includes(info.protocol)) {
    throw new Error('Versión de transferencia de Recipe Lab incompatible.');
  }
  const catalog = await getJson('/api/files', 16 * 1024 * 1024);
  if (!Array.isArray(catalog.files)) throw new Error('El catálogo de Recipe Lab no es válido.');
  const entries = catalog.files.flatMap((file) => {
    if (!file || typeof file.path !== 'string' || !pictureTypes.test(file.path) || !number(file.size)) return [];
    const parts = file.path.split('/');
    if (parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\'))) return [];
    const name = pictureName(parts.at(-1));
    const type = mediaType(name);
    const preview = new URL('/api/preview', base);
    preview.searchParams.set('path', file.path);
    const thumb = new URL(preview);
    thumb.searchParams.set('size', 'small');
    preview.searchParams.set('size', 'large');
    const timestamp = Number(file.modified);
    return [{ name, type, group: file.path.replace(pictureTypes, '').toLowerCase(),
      label: labelFor(name),
      date: Number.isFinite(timestamp) && timestamp > 0 && timestamp < 8.64e15 ? new Date(timestamp).toISOString() : '',
      size: file.size, remote: new URL('/files/' + parts.map(encodeURIComponent).join('/'), base),
      preview, thumb, ranges: true }];
  });
  return { camera: String(info.name || info.model || 'Recipe Lab'), entries };
}

async function localList(directory, signal) {
  const entries = [];
  let objects = 0;
  async function visit(folder, depth) {
    signal?.throwIfAborted();
    if (depth > 20) return;
    for (const file of await fs.readdir(folder, { withFileTypes: true })) {
      if (++objects > 100000) throw new Error('La carpeta contiene más de 100 000 elementos.');
      if (file.name.startsWith('.')) continue;
      const location = path.join(folder, file.name);
      if (file.isDirectory()) await visit(location, depth + 1);
      if (!file.isFile() || !pictureTypes.test(file.name)) continue;
      const info = await fs.lstat(location);
      const type = mediaType(file.name);
      if (!info.isFile() || !info.size) continue;
      entries.push({ name: pictureName(file.name), file: location, size: info.size, type,
        label: labelFor(file.name), date: info.mtime.toISOString(),
        group: path.relative(directory, location).replace(pictureTypes, '').toLowerCase(),
        stat: info });
    }
  }
  await visit(directory, 0);
  return { camera: path.basename(directory) || directory, entries };
}

module.exports = { mediaType, cameraUrl, collect, localList, pictureTypes, recipeLabList, request, sonyList };
