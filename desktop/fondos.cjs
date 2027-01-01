const fs = require('node:fs/promises');
const path = require('node:path');
const { randomInt } = require('node:crypto');

const valid = /\.(png|jpe?g|webp)$/i;

class Fondos {
  constructor(catalog, documents, home) {
    this.catalog = catalog;
    this.defaults = [...new Set([documents, path.join(home, 'Documentos'), path.join(home, 'Documents')])]
      .map(base => path.join(base, 'Personalizacion', 'Discord'));
  }

  async list(folder, numbered=false) {
    const entries = await fs.readdir(folder, {withFileTypes:true}).catch(()=>[]);
    return entries.filter(e=>e.isFile() && valid.test(e.name) &&
      (!numbered || /^\d+\./.test(e.name)))
      .map(e=>path.join(folder,e.name)).sort((a,b)=>a.localeCompare(b,'es',{numeric:true}));
  }

  async read(action, chosen) {
    let folder = this.catalog.get('wall.folder');
    let file = this.catalog.get('wall.file');
    let hidden = this.catalog.get('wall.hidden') === '1';
    const opacity = this.catalog.get('wall.opacity');
    if (action === 'opacity') {
      if (!Number.isInteger(chosen) || chosen<0 || chosen>70) throw Error('Intensidad no válida.');
      this.catalog.set('wall.opacity',String(chosen));
      return;
    }
    if (action === 'hide') {
      this.catalog.set('wall.hidden','1');
      return {hidden:true,opacity};
    }
    if (action === 'initial' && hidden) return {hidden:true,opacity};
    if (action === 'auto') {folder=''; file='';}
    if (action === 'folder') {folder=chosen; file='';}
    if (action === 'file') {
      if (!valid.test(chosen)) throw Error('Elige una imagen PNG, JPEG o WebP.');
      file=chosen;
      folder=path.dirname(file);
    }
    let files=[];
    if (folder) files=await this.list(folder);
    else {
      for (const dir of this.defaults) {
        files=await this.list(dir,true);
        if(files.length) break;
      }
    }
    if(!files.length) {
      if (!folder && ['initial','show','next'].includes(action)) return {empty:true,opacity};
      throw Error('No hay imágenes disponibles. Elige otra carpeta de fondos.');
    }
    if(action==='file' && !files.includes(file)) throw Error('La imagen no está disponible.');
    if (!files.includes(file)) file=files[0];
    else if (action==='next' && files.length>1) {
      const index=files.indexOf(file);
      file=files[(index+1+randomInt(files.length-1))%files.length];
    }
    const info=await fs.lstat(file);
    if(!info.isFile() || !info.size || info.size>40*1024*1024) throw Error('El fondo debe ser una imagen de hasta 40 MB.');
    const bytes=await fs.readFile(file);
    this.catalog.set('wall.folder',folder||'');
    this.catalog.set('wall.file',file);
    this.catalog.set('wall.hidden','0');
    return {name:path.basename(file),count:files.length,bytes,opacity};
  }
}
module.exports={Fondos};
