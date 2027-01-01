const fs = require('node:fs/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const exifr = require('exifr');
const { collect, request } = require('./sources.cjs');

function expectedMagic(buffer, type) {
  if (type === 'jpg') return buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  if (buffer.length < 4) return false;
  return ['49492a00', '4d4d002a'].includes(buffer.subarray(0, 4).toString('hex'));
}

async function inspectFile(file, type) {
  const info = await fs.lstat(file);
  if (!info.isFile()) throw new Error('El archivo de origen cambió.');
  const input = await fs.open(file, 'r');
  try {
    await require('./validar.cjs').validar(input, info.size, type);
  } finally {
    await input.close();
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return { size: info.size, hash: hash.digest('hex') };
}

async function exifHeader(file) {
  const input=await fs.open(file,'r');
  try {
    const bytes=Buffer.alloc(Math.min((await input.stat()).size,2*1024*1024));
    const {bytesRead}=await input.read(bytes,0,bytes.length,0);
    return bytes.subarray(0,bytesRead);
  } finally { await input.close(); }
}

async function metadata(file, type, fallback) {
  if (type === 'video') return { type, date:fallback.date, width:fallback.width, height:fallback.height };
  const tags = await exifr.parse(await exifHeader(file), [
    'DateTimeOriginal', 'CreateDate', 'ExifImageWidth', 'ExifImageHeight', 'ImageWidth',
    'ImageHeight', 'Orientation', 'Model', 'ISO', 'ExposureTime', 'FNumber', 'FocalLength', 'LensModel'
  ]).catch(() => null);
  const capture = tags?.DateTimeOriginal || tags?.CreateDate;
  return { type, date: capture instanceof Date && !Number.isNaN(capture.getTime()) ? capture.toISOString() : fallback.date,
    width: Number(tags?.ExifImageWidth || tags?.ImageWidth) || fallback.width || 0,
    height: Number(tags?.ExifImageHeight || tags?.ImageHeight) || fallback.height || 0,
    orientation: typeof tags?.Orientation === 'string' ? tags.Orientation : undefined,
    model: typeof tags?.Model === 'string' ? tags.Model : undefined,
    iso: Number(tags?.ISO) || undefined, shutter: Number(tags?.ExposureTime) || undefined,
    lens: tags?.LensModel, focal: Number(tags?.FocalLength) || undefined, aperture: Number(tags?.FNumber) || undefined };
}

async function readPreview(entry, large, signal) {
  if (entry.type === 'video') {
    if (!large && entry.thumb) {
      const bytes = await collect(await request(entry.thumb,{signal}), 3*1024*1024);
      if (expectedMagic(bytes,'jpg')) return {bytes};
    }
    throw new Error('Importa el vídeo para abrirlo desde la biblioteca.');
  }
  if (entry.file) {
    const stat = await fs.lstat(entry.file);
    if (!stat.isFile()) throw new Error('El archivo ya no está disponible.');
    if (entry.type === 'arw' || !large) {
      const header = await exifHeader(entry.file);
      const thumbnail = await exifr.thumbnail(header).catch(() => null);
      if (thumbnail && expectedMagic(Buffer.from(thumbnail), 'jpg')) {
        const orientation = await exifr.orientation(header).catch(() => 1);
        return { bytes: thumbnail, orientation };
      }
      if (entry.type === 'arw') throw new Error('El RAW no tiene una vista JPEG legible.');
    }
    return { bytes: await collect(createReadStream(entry.file, { signal }), 48 * 1024 * 1024) };
  }
  const targets = large ? [entry.preview || entry.remote] : [entry.thumb, entry.preview || entry.remote];
  for (const url of targets.filter(Boolean)) {
    try {
      const response = await request(url, { signal });
      if (entry.type === 'arw' && url === entry.remote) {
        response.destroy();
        continue;
      }
      const degrees = Number(response.headers['x-orientation']);
      const limit = entry.thumb === url ? 3 * 1024 * 1024 : 48 * 1024 * 1024;
      const bytes = await collect(response, limit);
      if (!expectedMagic(bytes, 'jpg')) throw new Error('La vista no es un JPEG válido.');
      const embedded = entry.type === 'arw' || url === entry.thumb;
      return { bytes, orientation: embedded && Number.isInteger(degrees) && degrees >= 1 && degrees <= 8 ? degrees : 1 };
    } catch (error) {
      if (signal?.aborted || url === targets.at(-1)) throw error;
    }
  }
  throw new Error('Vista previa no disponible.');
}

async function copyEntry(entry, partial, signal, progress) {
  let offset = 0;
  if (entry.ranges) {
    const previous = await fs.stat(partial).catch(() => null);
    if (previous?.size < entry.size) offset = previous.size;
  }
  let input;
  let expected = entry.size;
  if (entry.file) {
    const current = await fs.lstat(entry.file);
    if (!current.isFile() || current.size !== entry.size || (entry.stat && current.mtimeMs !== entry.stat.mtimeMs)) {
      throw new Error('El archivo de origen cambió. Actualiza el catálogo.');
    }
    input = createReadStream(entry.file, { signal });
  } else {
    const headers = offset ? { Range: 'bytes=' + offset + '-' } : {};
    if (offset && entry.validator) headers['If-Range'] = entry.validator;
    input = await request(entry.remote, { signal, headers });
    if (input.statusCode === 206 && entry.validator && input.headers.etag !== entry.validator) {
      input.destroy();
      await fs.rm(partial,{force:true});
      throw new Error('El archivo remoto cambió. Reintenta desde el principio.');
    }
    const etag = input.headers.etag;
    if (entry.resume && etag && /^"[^"]+"$/.test(etag) && expected && (!offset || entry.validator === etag)) {
      entry.validator = etag;
      entry.ranges = true;
      entry.resume(etag);
    }
    if (input.statusCode === 206) {
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(input.headers['content-range'] || '');
      if (!offset || !range || Number(range[1]) !== offset ||
          Number(range[2]) !== expected - 1 || Number(range[3]) !== expected) {
        input.destroy();
        await fs.rm(partial, { force: true });
        throw new Error('La cámara devolvió un rango inesperado. Reintenta para descargar el archivo completo.');
      }
    } else {
      offset = 0;
    }
    const length = Number(input.headers['content-length']);
    if (length > 0 && (!Number.isSafeInteger(length) || (expected && length + offset !== expected))) {
      input.destroy();
      await fs.rm(partial, { force: true });
      throw new Error('El tamaño de la cámara cambió. Actualiza el catálogo.');
    }
    expected ||= length > 0 ? length + offset : 0;
  }
  let written = offset;
  let lastUpdate = 0;
  progress(written, expected);
  const meter = new Transform({ transform(chunk, encoding, done) {
    written += chunk.length;
    if (expected && written > expected) {
      done(new Error('Se recibieron más bytes de los anunciados.'));
      return;
    }
    if (Date.now() - lastUpdate >= 125) {
      progress(written, expected);
      lastUpdate = Date.now();
    }
    done(null, chunk);
  } });
  try {
    await pipeline(input, meter, createWriteStream(partial, { flags: offset ? 'a' : 'w' }), { signal });
    if ((expected && written !== expected) || !written) throw new Error('La descarga quedó incompleta.');
    if (entry.file) {
      const current = await fs.lstat(entry.file);
      if (!current.isFile() || current.size !== entry.size || (entry.stat && current.mtimeMs !== entry.stat.mtimeMs)) {
        throw new Error('El archivo de origen cambió durante la copia.');
      }
    }
  } catch (error) {
    if (!entry.ranges || written >= expected) await fs.rm(partial, { force: true });
    throw error;
  }
  progress(written, expected);
}

function outputName(name) {
  const original = path.parse(name);
  let stem = original.name.slice(0, 100).replace(/[. ]+$/, '') || 'Foto';
  if (/^(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])(?:\.|$)/i.test(stem)) stem = '_' + stem;
  return [stem, original.ext];
}

async function publish(partial, directory, name) {
  const [stem, ext] = outputName(name);
  for (let suffix = 1; suffix < 10000; suffix++) {
    const output = path.join(directory, stem + (suffix === 1 ? '' : ' (' + suffix + ')') + ext);
    try {
      await fs.link(partial, output);
      await fs.unlink(partial);
      return output;
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      if (!['EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(error.code)) throw error;
      // This directory is unique to this session, and imports run one at a time.
      try {
        await fs.lstat(output);
        continue;
      } catch (statError) {
        if (statError.code !== 'ENOENT') throw statError;
      }
      await fs.rename(partial, output);
      return output;
    }
  }
  throw new Error('Hay demasiados archivos con ese nombre.');
}

async function saveEntry({ entry, staging, sessionDir, signal, progress, findDuplicate }) {
  const partial = path.join(staging, entry.id + '.part');
  for (let attempt=0;;attempt++) {
    try { await copyEntry(entry, partial, signal, progress); break; }
    catch(error) {
      if (!entry.retry || attempt || signal.aborted || !['ECONNRESET','ETIMEDOUT','EPIPE','ERR_STREAM_PREMATURE_CLOSE'].includes(error.code)) throw error;
      await require('node:timers/promises').setTimeout(800,null,{signal});
    }
  }
  let identity;
  try {
    identity = await inspectFile(partial, entry.type);
  } catch (error) {
    await fs.rm(partial, { force: true });
    throw error;
  }
  signal?.throwIfAborted();
  if (await findDuplicate(identity)) {
    await fs.rm(partial, { force: true });
    return null;
  }
  const tags = await metadata(partial, entry.type, entry);
  signal?.throwIfAborted();
  const file = await publish(partial, sessionDir, entry.name);
  return { id: randomUUID(), ...identity, ...tags, sourceGroup: entry.group, name: path.basename(file), file, label: entry.label,
    importedAt: new Date().toISOString() };
}

module.exports = { expectedMagic, inspectFile, metadata, readPreview, saveEntry };
