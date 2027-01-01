const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {randomUUID}=require('node:crypto');
const {scanCard}=require('../desktop/usb-source.cjs');
const {sonyList,recipeLabList}=require('../desktop/sources.cjs');
const {saveEntry,inspectFile}=require('../desktop/transfer.cjs');
const {Catalogo}=require('../desktop/catalogo.cjs');

function atom(type,n) {
  const bytes=Buffer.alloc(n+8);
  bytes.writeUInt32BE(bytes.length);
  bytes.write(type,4);
  return bytes;
}
const mp4=Buffer.concat([atom('ftyp',12),atom('moov',20),atom('mdat',100000)]);
async function temp(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'fotiva-'));
  t.after(()=>fs.rm(root,{force:true,recursive:true}));
  return root;
}
async function copy(entry,root) {
  return saveEntry({entry:{...entry,id:randomUUID()},staging:root,sessionDir:root,
    signal:new AbortController().signal,progress(){},findDuplicate:async()=>false});
}
test('USB incluye MP_ROOT, PRIVATE y DCIM y conserva el contenido',async t=>{
  const root=await temp(t), out=await temp(t);
  const mts=Buffer.alloc(192*5);
  for(let i=4;i<mts.length;i+=192)mts[i]=71;
  for(const [file,bytes] of [['MP_ROOT/100ANV01/MAH00001.MP4',mp4],['PRIVATE/AVCHD/BDMV/STREAM/00001.MTS',mts],['DCIM/100CANON/MVI001.MOV',mp4]]) {
    await fs.mkdir(path.dirname(path.join(root,file)),{recursive:true});
    await fs.writeFile(path.join(root,file),bytes);
  }
  const {entries}=await scanCard(root);
  assert.equal(entries.length,3);
  for(const item of entries) {
    assert.equal(item.type,'video');
    const result=await copy(item,out);
    assert.deepEqual(await fs.readFile(result.file),await fs.readFile(item.file));
  }
});
test('Sony, DLNA y Recipe Lab conservan el vídeo en lugar de importar su miniatura',async t=>{
  const root=await temp(t);
  const server=http.createServer((req,res)=>{
    if(req.url==='/api/info')return res.end(JSON.stringify({app:'recipe-lab',protocol:7}));
    if(req.url==='/api/files')return res.end(JSON.stringify({files:[{path:'MP_ROOT/clip.MP4',size:mp4.length}]}));
    if(req.method==='GET')return res.end(mp4);
    let body='';
    req.on('data',b=>body+=b);
    req.on('end',()=>{
      const data=body.includes('PhotoRoot')?'':'<item><title>clip.MP4</title><res protocolInfo="http-get:*:image/jpeg:*">/cover.jpg</res><res size="'+mp4.length+'" protocolInfo="http-get:*:video/mp4:*">/clip.MP4</res></item>';
      res.end('<Envelope><Body><BrowseResponse><Result>&lt;DIDL-Lite&gt;'+data.replaceAll('<','&lt;').replaceAll('>','&gt;')+'&lt;/DIDL-Lite&gt;</Result></BrowseResponse></Body></Envelope>');
    });
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>server.close());
  const base=new URL('http://127.0.0.1:'+server.address().port+'/content');
  for(const source of [await sonyList(base),await sonyList(base,undefined,true),await recipeLabList(base)]){
    assert.equal(source.entries.length,1);
    assert.equal(source.entries[0].type,'video');
    const item=await copy(source.entries[0],root);
    assert.deepEqual(await fs.readFile(item.file),mp4);
  }
});
test('Rechaza cabeceras sueltas y vídeos cortados',async t=>{
  const root=await temp(t);
  for(const [type,data] of [['jpg',Buffer.from('ffd8ff','hex')],['arw',Buffer.from('49492a00','hex')],['video',mp4.subarray(0,-1)]]){
    const file=path.join(root,type);
    await fs.writeFile(file,data);
    await assert.rejects(inspectFile(file,type));
  }
});
test('El índice migra una sola vez y conserva el catálogo anterior',async t=>{
  const root=await temp(t);
  const old=JSON.stringify({version:1,destination:root,index:[{id:'uno',root,size:123,hash:'abc'}]});
  const json=path.join(root,'biblioteca.json');
  await fs.writeFile(json,old);
  const c=new Catalogo(root);
  await c.migrate(root,'');
  c.put({...c.find('uno'),rating:5});
  await c.migrate(root,'');
  assert.equal(c.all().length,1);
  assert.equal(c.matches(root,{size:123,hash:'abc'})[0].rating,5);
  c.db.close();
  assert.equal(await fs.readFile(json,'utf8'),old);
});
