// Validación estructural de contenedores. No requiere decodificar el vídeo.
async function validar(input, size, type) {
  const fail = () => { throw new Error('Archivo incompleto o formato ' + type.toUpperCase() + ' no válido.'); };
  async function leer(offset, n) {
    if (offset < 0 || offset+n > size) fail();
    const data = Buffer.alloc(n);
    if ((await input.read(data,0,n,offset)).bytesRead !== n) fail();
    return data;
  }
  const h = await leer(0, Math.min(size, 512));
  const text = (offset,n) => h.toString('latin1',offset,offset+n);
  if (size < 16) fail();
  if (type === 'jpg') {
    if (h.readUIntBE(0,3) !== 0xffd8ff) fail();
    const tail = await leer(Math.max(0,size-65536), Math.min(size,65536));
    if (!tail.includes(Buffer.from([255,217]))) fail();
    let pos = 2, frame = false;
    for (let count = 0; count < 4096; count++) {
      const marker = await leer(pos,4);
      if (marker[0] !== 255) fail();
      if (marker[1] === 255) { pos++; continue; }
      const length = marker.readUInt16BE(2);
      if (length < 2 || pos+2+length >= size) fail();
      if (marker[1] >= 192 && marker[1] <= 207 && ![196,200,204].includes(marker[1]) && length >= 8) frame = true;
      if (marker[1] === 218 && frame) return;
      pos += 2+length;
    }
    fail();
  }
  if (type === 'arw') {
    if (text(0,16) === 'FUJIFILMCCD-RAW ' && size > 1024) return;
    if (text(4,4) === 'ftyp' && text(8,3) === 'crx' && size > 1024) return;
    const little = text(0,2) === 'II';
    if (!little && text(0,2) !== 'MM') fail();
    const u16 = (b,i) => little ? b.readUInt16LE(i) : b.readUInt16BE(i);
    if (![42,85,0x4f52,0x5352].includes(u16(h,2))) fail();
    const offset = little ? h.readUInt32LE(4) : h.readUInt32BE(4);
    const count = u16(await leer(offset,2),0);
    if (offset < 8 || !count || offset+6+count*12 > size) fail();
    return;
  }
  if (type !== 'video') fail();
  if (text(0,4) === 'RIFF' && text(8,4) === 'AVI ' && h.readUInt32LE(4)+8 <= size) return;
  if (size >= 512 && (h.readUInt32BE() === 0x1a45dfa3 || h.readUInt32BE() === 0x060e2b34 ||
      h.readUInt32BE() === 0x000001ba || [0,188,376].every(i=>h[i]===71) || [4,196,388].every(i=>h[i]===71))) return;
  let pos = 0, media = false, info = false;
  for (let i=0; pos < size && i<100000; i++) {
    const header = await leer(pos,8);
    const atom = header.toString('latin1',4);
    let n = header.readUInt32BE() || size-pos;
    if (n===1) {
      n = Number((await leer(pos+8,8)).readBigUInt64BE());
      if (n<16) fail();
    }
    if (n<8 || pos+n>size) fail();
    if (atom==='moov' && n>8) info = true;
    if (atom==='mdat' && n>8) media = true;
    pos += n;
  }
  if (pos !== size || !media || !info) fail();
}
module.exports = { validar };
