// TIFF mínimo para probar transporte y lectura de EXIF sin descargar una foto.
// No prueba la decodificación del sensor de una cámara física.
function synthetic(jpeg) {
  const raw = Buffer.alloc(640000);
  raw.write('II'); raw.writeUInt16LE(42,2); raw.writeUInt32LE(8,4);
  function entry(pos,key,type,n,value) {
    raw.writeUInt16LE(key,pos);
    raw.writeUInt16LE(type,pos+2);
    raw.writeUInt32LE(n,pos+4);
    raw.writeUInt32LE(value,pos+8);
  }
  raw.writeUInt16LE(2,8);
  entry(10,272,2,10,100);
  entry(22,306,2,20,120);
  raw.writeUInt32LE(40,34);
  raw.writeUInt16LE(3,40);
  entry(42,259,3,1,6);
  entry(54,513,4,1,160);
  entry(66,514,4,1,jpeg.length);
  raw.write('ILCE-6000',100);
  raw.write('2026:12:10 10:20:00',120);
  jpeg.copy(raw,160);
  return raw;
}
module.exports={ synthetic };
