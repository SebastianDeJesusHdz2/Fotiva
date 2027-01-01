const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {Fondos}=require('../desktop/fondos.cjs');
const {Catalogo}=require('../desktop/catalogo.cjs');

async function fixture(t) {
  const home=await fs.mkdtemp(path.join(os.tmpdir(),'fotiva-'));
  const dir=path.join(home,'Documentos','Personalizacion','Discord');
  await fs.mkdir(dir,{recursive:true});
  const db=new Catalogo(home);
  t.after(async()=>{db.db.close();await fs.rm(home,{recursive:true,force:true});});
  const open=()=>new Fondos(db,path.join(home,'Documents'),home);
  const add=name=>fs.copyFile(path.join(__dirname,'../assets/fotiva.png'),path.join(dir,name));
  return {open,add,dir,db};
}

test('Discord usa solo imágenes numeradas y conserva imagen, intensidad y visibilidad',async t=>{
  const {open,add}=await fixture(t);
  await Promise.all(['10.png','2.PNG','otra.png','3.js'].map(add));
  const initial=await open().read('initial');
  assert.equal(initial.count,2);
  assert.equal(initial.name,'2.PNG');
  assert.equal((await open().read('next')).name,'10.png');
  await open().read('opacity',42);
  await open().read('hide');
  assert.equal((await open().read('initial')).hidden,true);
  await open().read('show');
  const saved=await open().read('initial');
  assert.equal(saved.name,'10.png');
  assert.equal(saved.opacity,'42');
});

test('El selector manual admite otros nombres y tolera archivos retirados',async t=>{
  const {open,add,dir}=await fixture(t);
  await add('fondo.png');
  assert.ok((await open().read('initial')).empty);
  assert.ok((await open().read('show')).empty);
  await assert.rejects(open().read('opacity',99));
  await assert.rejects(open().read('file',path.join(dir,'3.js')));
  assert.equal((await open().read('folder',dir)).name,'fondo.png');
  await add('1.png');
  await fs.unlink(path.join(dir,'fondo.png'));
  assert.equal((await open().read('initial')).name,'1.png');
});

test('Editar metadatos mantiene el orden de importación',async t=>{
  const {db}=await fixture(t);
  const item={id:'a',root:'fotos',hash:'123',size:10};
  db.put(item);
  db.put({...item,id:'b'});
  db.put({...item,favorite:true});
  assert.deepEqual(db.all().map(p=>p.id),['b','a']);
  assert.ok(db.find('a').favorite);
});
