const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const { sonyList, recipeLabList, localList, cameraUrl } = require('../desktop/sources.cjs');
const { saveEntry, inspectFile, readPreview } = require('../desktop/transfer.cjs');
const { isOnLink } = require('../desktop/camera-host.cjs');
const { assertOutsideCard } = require('../desktop/usb-source.cjs');

const synthetic=process.env.FOTIVA_SYNTHETIC==='1';
const card=path.resolve(synthetic?'.build/synthetic-card':'.build/test-card');
const fixture = path.join(card,'DCIM/100MSDCF');
const scratch = path.resolve('.build/test-transfer');
const rawPath = path.join(fixture, 'DSC00001.ARW');
let jpeg;
let raw;
let server;
let url;
let lastRange;
let interrupt = false;

function xml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function sonyResponse(req, res) {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const directory = body.includes('<ObjectID>PhotoRoot');
    const first = body.includes('<StartingIndex>0');
    assert.match(req.headers.soapaction, /ContentDirectory:1#Browse/);
    assert.equal(req.headers.connection, 'close');
    assert.match(body, /s:encodingStyle="http:\/\/schemas.xmlsoap.org\/soap\/encoding/);
    const host = 'http://' + req.headers.host;
    const item = (title, resource) => `<item><dc:title>${title}</dc:title><res protocolInfo="http-get:*:image/jpeg:DLNA.ORG_PN=JPEG_TN" resolution="160x120" size="37">${host}/thumbnail.jpg</res><res protocolInfo="http-get:*:image/jpeg:DLNA.ORG_PN=JPEG_LRG" resolution="640x426" size="${jpeg.length}">${host}/${resource}?id=1&amp;type=jpg</res></item>`;
    const entry = directory ? '<container id="one&amp;two"><dc:title>DCIM</dc:title></container>'
      : first ? item('DSC00001.JPG', 'full.jpg') : item('DSC00002.ARW', 'converted.jpg');
    res.end(`<s:Envelope><s:Body><u:BrowseResponse><Result>${xml('<DIDL-Lite>' + entry + '</DIDL-Lite>')}</Result><NumberReturned>1</NumberReturned><TotalMatches>${directory ? 1 : 2}</TotalMatches></u:BrowseResponse></s:Body></s:Envelope>`);
  });
}

before(async () => {
  await fs.mkdir(scratch, { recursive: true });
  if(synthetic) {
    await fs.mkdir(fixture,{recursive:true});
    const {execFileSync}=require('node:child_process');
    execFileSync('magick',['-size','640x426','gradient:#273e30-#a4b572',path.join(fixture,'DSC00001.JPG')]);
  }
  jpeg = await fs.readFile(path.join(fixture, 'DSC00001.JPG'));
  if(synthetic) await fs.writeFile(rawPath,require('./synthetic.cjs').synthetic(jpeg));
  raw = await fs.readFile(rawPath);
  server = http.createServer((req, res) => {
    const location = new URL(req.url, 'http://127.0.0.1');
    if (location.pathname === '/upnp/control/ContentDirectory') return sonyResponse(req, res);
    if (location.pathname === '/api/info') return res.end(JSON.stringify({ app: 'recipe-lab', protocol: 7, name: 'Sony α6000' }));
    if (location.pathname === '/api/files') return res.end(JSON.stringify({ files: [
      { path: 'DCIM/100MSDCF/DSC00001.ARW', size: raw.length, modified: 1608840000000 },
      { path: 'DCIM/100MSDCF/DSC00001.JPG', size: jpeg.length, modified: 1608840000000 },
      { path: '../privado.JPG', size: jpeg.length, modified: 1608840000000 }
    ] }));
    if (location.pathname.startsWith('/files/') && location.pathname.endsWith('.ARW')) {
      lastRange = req.headers.range;
      if (req.headers.range) {
        const offset = Number(/bytes=(\d+)-/.exec(req.headers.range)?.[1]);
        res.writeHead(206, { 'Content-Range': `bytes ${offset}-${raw.length - 1}/${raw.length}`,
          'Content-Length': raw.length - offset });
        return res.end(raw.subarray(offset));
      }
      res.setHeader('Content-Length', raw.length);
      if (interrupt) {
        interrupt = false;
        res.write(raw.subarray(0, 256000), () => setTimeout(() => res.destroy(), 40));
        return;
      }
      return res.end(raw);
    }
    if (/\.jpg$/i.test(location.pathname) || location.pathname === '/api/preview') {
      res.setHeader('Content-Length', jpeg.length);
      return res.end(jpeg);
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = new URL('http://127.0.0.1:' + server.address().port);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fs.rm(scratch, { recursive: true, force: true });
});

function digest(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function setupEntry(entry, overrides = {}) {
  const staging = await fs.mkdtemp(path.join(scratch, 'staging-'));
  const sessionDir = await fs.mkdtemp(path.join(scratch, 'import-'));
  return { entry: { ...entry, id: randomUUID(), ...overrides }, staging, sessionDir,
    progress() {}, findDuplicate: async () => false };
}

function verifyCopy(result, bytes) {
  assert.equal(result.hash, digest(bytes));
  assert.equal(result.size, bytes.length);
  return fs.readFile(result.file).then((saved) => assert.deepEqual(saved, bytes));
}

test('Sony: enumera subcarpetas y páginas, y rotula una conversión como JPEG', async () => {
  const catalog = await sonyList(url);
  assert.equal(catalog.entries.length, 2);
  assert.equal(catalog.entries[0].name, 'DSC00001.JPG');
  assert.equal(catalog.entries[0].width, 640);
  assert.equal(catalog.entries[1].label, 'JPEG convertido');
  assert.equal(catalog.entries[1].name, 'DSC00002.JPG');
  const selected = await setupEntry(catalog.entries[0]);
  await verifyCopy(await saveEntry(selected), jpeg);
  const duplicate = await saveEntry({ ...selected, findDuplicate: async ({ hash }) => hash === digest(jpeg) });
  assert.equal(duplicate, null);
  assert.equal((await fs.readdir(selected.sessionDir)).length, 1);
});

test('Recipe Lab: agrupa dos originales e importa un archivo de prueba reanudando con rangos', async () => {
  const { entries } = await recipeLabList(url);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].group, entries[1].group);
  const selected = await setupEntry(entries.find((entry) => entry.type === 'arw'));
  await fs.writeFile(path.join(selected.staging, selected.entry.id + '.part'), raw.subarray(0, 117000));
  const result = await saveEntry(selected);
  assert.equal(lastRange, 'bytes=117000-');
  assert.equal(result.model, 'ILCE-6000');
  assert.ok(result.date);
  await verifyCopy(result, raw);
  assert.deepEqual((await fs.readdir(selected.staging)), []);
  const jpegEntry = { ...entries[1], id: randomUUID() };
  await verifyCopy(await saveEntry({ ...selected, entry: jpegEntry }), jpeg);
});

test('Una conexión interrumpida no publica un archivo parcial y se puede reintentar', async () => {
  const { entries } = await recipeLabList(url);
  const selected = await setupEntry(entries.find((entry) => entry.type === 'arw'));
  interrupt = true;
  await assert.rejects(saveEntry(selected));
  assert.deepEqual(await fs.readdir(selected.sessionDir), []);
  const partial = await fs.stat(path.join(selected.staging, selected.entry.id + '.part'));
  assert.equal(partial.size, 256000);
  await verifyCopy(await saveEntry(selected), raw);
  assert.equal(lastRange, 'bytes=256000-');
});

test('Carpeta: conserva bytes, miniatura RAW y metadatos, y rechaza un archivo renombrado', async () => {
  const { entries } = await localList(card);
  assert.equal(entries.length, 2);
  const selected = await setupEntry(entries.find((entry) => entry.type === 'arw'));
  const thumb = await readPreview(selected.entry, true);
  assert.equal(Buffer.from(thumb.bytes).subarray(0, 3).toString('hex'), 'ffd8ff');
  const original = await inspectFile(rawPath, 'arw');
  await verifyCopy(await saveEntry(selected), raw);
  assert.equal((await inspectFile(rawPath, 'arw')).hash, original.hash);
  const bogus = await setupEntry(entries.find((entry) => entry.type === 'jpg'), { name: 'FALSO.ARW', type: 'arw' });
  await assert.rejects(saveEntry(bogus), /formato ARW/);
  assert.deepEqual(await fs.readdir(bogus.sessionDir), []);
});

test('Flujo de importación: retiene ambas fotos si el nombre coincide pero los bytes difieren', async () => {
  const { entries } = await localList(card);
  const selected = await setupEntry(entries.find((entry) => entry.type === 'jpg'));
  const first = await saveEntry(selected);
  const alternate = Buffer.concat([jpeg, Buffer.from('different')]);
  const alternateFile = path.join(scratch, 'different.JPG');
  await fs.writeFile(alternateFile, alternate);
  const other = { ...selected.entry, id: randomUUID(), file: alternateFile, size: alternate.length, stat: null };
  const second = await saveEntry({ ...selected, entry: other, findDuplicate: async ({ hash }) => hash === first.hash });
  assert.equal(second.name, 'DSC00001 (2).JPG');
  await verifyCopy(first, jpeg);
  await verifyCopy(second, alternate);
});

test('El destino de una tarjeta USB queda protegido incluso si se accede con un enlace', async () => {
  const card = await fs.mkdtemp(path.join(scratch, 'card-'));
  const link = path.join(scratch, 'enlace-a-tarjeta');
  await fs.symlink(card, link);
  await assert.rejects(assertOutsideCard(path.join(link, 'nueva', 'otra'), card), /fuera de la tarjeta/);
  await assertOutsideCard(path.join(scratch, 'en-la-computadora'), card);
});

test('La dirección de conexión es únicamente local', () => {
  assert.throws(() => cameraUrl('8.8.8.8', 64321), /IPv4 local/);
  assert.equal(cameraUrl('192.168.122.1', 64321).hostname, '192.168.122.1');
});

test('Identifica que la dirección de la Sony pertenece a la red DIRECT real', () => {
  const direct = { wifi: [{ family: 'IPv4', address: '10.0.1.1', netmask: '255.255.0.0', internal: false }] };
  assert.equal(isOnLink('10.0.0.1', direct), true);
  assert.equal(isOnLink('192.168.122.1', direct), false);
  assert.equal(isOnLink('10.0.1.1', direct), false);
});
