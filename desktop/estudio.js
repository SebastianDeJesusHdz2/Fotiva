'use strict';

$('updates').onclick=async()=>{
  try { notice(await ui.updates()); } catch(error){notice(error.message,true);}
};
const selected = new Set();
let lastMarked, current, localView, original, zoom = 1, turns = 0, pending;
let rawWorker;
const panel = $('viewer-image');
const getList = () => localView ? libraryItems() : visiblePhotos();
const selectedItems = () => state.library.filter(p => selected.has(p.id));

for (const kind of ['source','library']) {
  const back=textElement('button','← Anterior','secondary more');
  back.id=kind+'-more-back';
  back.hidden=true;
  $(kind+'-more').before(back);
  back.onclick=()=>{
    state[kind+'Limit']-=72;
    if(kind==='library') { renderLibrary(); window.scrollTo(0,0); }
    else { sourceGrid(); $('incoming').scrollIntoView(); }
  };
}

function libraryItems() {
  const scope=$('scope').value, date=$('calendar').value;
  const words=$('query').value.toLowerCase().trim().split(/\s+/);
  const photos=state.library.filter(p=>{
    if (!!p.trash !== (scope==='trash')) return false;
    if (scope==='favorite' && !p.favorite) return false;
    if (['jpg','video','arw'].includes(scope) && p.type!==scope) return false;
    if (date && !p.date?.startsWith(date)) return false;
    if (scope.startsWith('album:') && p.album!==scope.slice(6)) return false;
    const text=[p.name,p.label,p.model,p.lens,p.date,p.album,p.tags,p.sessionName,p.rating+'★',
      'ISO '+(p.iso||''),p.aperture?'f/'+p.aperture:'',p.focal+'mm'].join(' ').toLowerCase();
    return words.every(w=>text.includes(w));
  }).sort((a,b)=>(b.date||'').localeCompare(a.date||''));
  if(scope!=='similar') return photos;
  const stills=photos.filter(p=>p.type!=='video');
  return stills.filter((p,i)=>[stills[i-1],stills[i+1]].some(q=>q && q.model===p.model &&
    q.type===p.type && Math.abs(Date.parse(q.date)-Date.parse(p.date))<=2000));
}

async function mark(ids,changes) {
  try {
    const saved=await ui.mark(ids,changes);
    const map=new Set(ids);
    for(const p of state.library) if(map.has(p.id)) Object.assign(p,saved);
    if ('trash' in changes) selected.clear();
    renderLibrary();
  } catch(error) {notice(error.message,true);}
}

function updateBatch() {
  $('batch').hidden=!selected.size;
  $('marked').textContent=selected.size+' seleccionados';
  $('compare').disabled=selected.size!==2 || selectedItems().some(p=>p.type==='video');
  $('discard').textContent=$('scope').value==='trash'?'Restaurar':'Papelera';
  const scope=$('scope'), old=scope.value;
  for(const o of [...scope.options]) if(o.value.startsWith('album:')) o.remove();
  for(const name of new Set(state.library.map(p=>p.album).filter(Boolean))) scope.add(new Option(name,'album:'+name));
  scope.value=old;
  if (!scope.value) scope.value='all';
  if (!$('summary').hidden) statistics();
}

function decorateCard(card,info,p) {
  const row=textElement('div','','mark-row');
  const tick=document.createElement('input');
  tick.type='checkbox';
  tick.checked=selected.has(p.id);
  tick.setAttribute('aria-label','Seleccionar '+p.name);
  tick.onclick=e=>{
    const photos=libraryItems();
    const a=photos.findIndex(x=>x.id===lastMarked), b=photos.indexOf(p);
    const range=e.shiftKey && a>=0?photos.slice(Math.min(a,b),Math.max(a,b)+1):[p];
    for(const item of range) tick.checked?selected.add(item.id):selected.delete(item.id);
    lastMarked=p.id;
    if(range.length>1) renderLibrary(); else updateBatch();
  };
  const favorite=textElement('button',p.favorite?'♥':'♡','link heart');
  favorite.title='Favorito';
  favorite.onclick=()=>mark([p.id],{favorite:!p.favorite});
  row.append(tick,textElement('small','★'.repeat(p.rating||0)),favorite);
  if(p.album || p.tags) info.append(textElement('small',[p.album,p.tags].filter(Boolean).join(' · ')));
  info.append(row);
  card.addEventListener('click',e=>{
    if ((e.ctrlKey || e.metaKey || e.shiftKey) && e.target!==tick) {
      e.stopPropagation();
      tick.dispatchEvent(new MouseEvent('click',{shiftKey:e.shiftKey}));
    }
  },true);
}
for (const id of ['query','scope','calendar']) $(id).oninput=()=>{
  selected.clear(); lastMarked=null; state.libraryLimit=72; renderLibrary();
};
$('clear').onclick=()=>{selected.clear();renderLibrary();};
$('discard').onclick=()=>mark([...selected],{trash:$('scope').value!=='trash'});
$('rating').onchange=e=>{if(e.target.value) mark([...selected],{rating:Number(e.target.value)});e.target.value='';};
for (const key of ['tags','album']) $(key).onclick=()=>{
  $('name-label').textContent=key==='tags'?'Etiquetas separadas por comas':'Nombre del álbum';
  $('name').value=selectedItems()[0]?.[key]||'';
  $('rename').returnValue='';
  $('rename').onclose=()=>{ if($('rename').returnValue==='ok') mark([...selected],{[key]:$('name').value}); };
  $('rename').showModal();
};
$('density').oninput=()=>document.documentElement.style.setProperty('--tile',$('density').value+'px');
function statistics() {
  const items=state.library.filter(x=>!x.trash);
  const common=key=>{
    const values=new Map();
    for(const p of items) {
      const v=key==='month'?p.date?.slice(0,7):p[key];
      if(v) values.set(v,(values.get(v)||0)+1);
    }
    return [...values].sort((a,b)=>b[1]-a[1]).slice(0,key==='month'?6:1).map(([v,n])=>v+' ('+n+')').join(', ')||'—';
  };
  const totals=['jpg','arw','video'].map(t=>items.filter(p=>p.type===t).length);
  $('summary').textContent=totals[0]+' JPEG  ·  '+totals[1]+' RAW  ·  '+totals[2]+' vídeos  ·  '+(readableBytes(items.reduce((a,p)=>a+p.size,0))||'0 B')+
    '\nMás usados   ·   ISO '+common('iso')+'   ·   ƒ/'+common('aperture')+'   ·   Focal '+common('focal')+'   ·   Objetivo '+common('lens')+
    '\nMeses con más archivos   ·   '+common('month');
}
$('stats').onclick=()=>{ $('summary').hidden=!$('summary').hidden; statistics(); };
$('theme').onclick=()=>localStorage.light=document.body.classList.toggle('light')?'1':'0';
document.body.classList.toggle('light',localStorage.light==='1');
const wall=document.createElement('img');
wall.className='wall';
document.body.prepend(wall);
function applyWall() {
  wall.hidden=!localStorage.wall || localStorage.hiddenWall==='1';
  $('opacity').hidden=wall.hidden;
  if(!wall.hidden) wall.src=localStorage.wall;
  wall.style.opacity=Number($('opacity').value)/100;
}
$('opacity').value=localStorage.opacity||22;
$('opacity').oninput=()=>{localStorage.opacity=$('opacity').value;applyWall();};
$('background').title='Elegir imagen · clic derecho para ocultar o mostrar';
$('background').onclick=()=>$('wall').click();
$('background').oncontextmenu=e=>{e.preventDefault();localStorage.hiddenWall=wall.hidden?'0':'1';applyWall();};
$('wall').onchange=async e=>{
  const file=e.target.files[0];
  if(!file) return;
  try {
    const bitmap=await createImageBitmap(file);
    const scale=Math.min(1,1920/Math.max(bitmap.width,bitmap.height));
    const c=document.createElement('canvas'); c.width=bitmap.width*scale; c.height=bitmap.height*scale;
    c.getContext('2d').drawImage(bitmap,0,0,c.width,c.height);
    bitmap.close();
    localStorage.wall=c.toDataURL('image/jpeg',.78); localStorage.hiddenWall='0'; applyWall();
  } catch { notice('No se pudo cargar el fondo.', true); }
};
applyWall();

function beginView(p,local) {
  current=p;localView=local;original=null;turns=0;zoom=1;
  rawWorker?.dispose();rawWorker=null;
  $('before').textContent='Ver original';
  $('message').textContent='';
  $('editor').hidden=true;
  $('export-preview').hidden=p.type==='video';
  for(const id of ['edit','hist','zoom']) $(id).hidden=p.type==='video';
  $('edit').hidden=!local || p.type==='video';
  $('raw').hidden=p.type!=='arw'||p.remoteOnly;
  $('save').hidden=!local;
  $('batch-save').hidden=!local || selected.size<2;
  panel.className='viewer-image';
  panel.style.removeProperty('--zoom');
  resetValues();
}
function move(delta) {
  const list=getList(), i=list.findIndex(p=>p.id===current?.id);
  if(i>=0 && list[i+delta]) showViewer(list[i+delta],localView);
}
$('next').onclick=()=>move(1);
$('prev').onclick=()=>move(-1);
$('full').onclick=()=>$('viewer').classList.toggle('full');
$('viewer').addEventListener('keydown',e=>{
  if (e.target.matches('input,select,video')) return;
  if (e.key==='ArrowLeft') move(-1);
  if (e.key==='ArrowRight') move(1);
});
$('viewer').addEventListener('close',()=>{rawWorker?.dispose();rawWorker=null;original=null;});
function scaleImage(value) {
  const img=panel.querySelector('img,canvas');
  if(!img||panel.classList.contains('split')) return;
  zoom=Math.min(800,Math.max(1,value));
  panel.classList.toggle('magnified',zoom!==1);
  img.style.width=zoom===1?'':Math.round((img.naturalWidth||img.width)*zoom/100)+'px';
  img.style.height=zoom===1?'':'auto';
}
$('zoom').onclick=()=>scaleImage(zoom===1?100:1);
panel.onwheel=e=>{
  const img=panel.querySelector('img,canvas');
  if(!img) return;
  e.preventDefault();
  const base=zoom===1?Math.min(panel.clientWidth/(img.naturalWidth||img.width),panel.clientHeight/(img.naturalHeight||img.height))*100:zoom;
  scaleImage(base*(e.deltaY>0?.84:1.2));
};
async function photoImage(p) {
  const {bytes}=await ui.preview(p.id,true);
  return createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
}
$('compare').onclick=async()=>{
  const pair=selectedItems();
  if(pair.length!==2) return;
  try {
    const images=await Promise.all(pair.map(photoImage));
    beginView(pair[0],true);
    viewerToken++;
    panel.className='viewer-image split';panel.replaceChildren();
    for(const img of images) {
      const c=document.createElement('canvas'); c.width=img.width;c.height=img.height;
      c.getContext('2d').drawImage(img,0,0);img.close();panel.append(c);
    }
    $('viewer-title').textContent=pair.map(p=>p.name).join('  ·  ');
    $('viewer-detail').textContent='Comparación';
    for(const id of ['raw','edit','hist','zoom','export-preview','reveal']) $(id).hidden=true;
    $('viewer').showModal();
  } catch(error){notice(error.message,true);}
};

$('raw').onclick=async()=>{
  const token=++viewerToken;
  $('message').textContent='Revelando…';
  try {
    const {default:Raw}=await import('./node_modules/libraw-wasm/dist/index.js');
    if(token!==viewerToken)return;
    rawWorker?.dispose();
    const decoder=rawWorker=new Raw();
    try {
      await decoder.open(await ui.raw(current.id),{useCameraWb:true,outputBps:8});
      const image=await decoder.imageData();
      if(token!==viewerToken) return;
      if(!image || image.colors!==3 || image.bits!==8) throw Error('RAW no compatible');
      const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
      const ctx=c.getContext('2d'), pixels=ctx.createImageData(c.width,c.height);
      for(let i=0,j=0;i<pixels.data.length;i+=4) {
        pixels.data[i]=image.data[j++];pixels.data[i+1]=image.data[j++];pixels.data[i+2]=image.data[j++];pixels.data[i+3]=255;
      }
      ctx.putImageData(pixels,0,0); original=c;panel.classList.remove('magnified');zoom=1;panel.replaceChildren(c);$('editor').hidden=true;
      $('message').textContent='LibRaw · '+c.width+' × '+c.height;
    } finally {decoder.dispose();if(rawWorker===decoder)rawWorker=null;}
  } catch(error){if(token===viewerToken)$('message').textContent=error.message;}
};

const controls={};
for(const [key,title] of Object.entries({exposure:'Exposición',contrast:'Contraste',shadow:'Sombras',light:'Luces',saturation:'Saturación',temp:'Temperatura',sharp:'Nitidez',crop:'Recorte central'})) {
  const label=textElement('label',title);
  const bar=document.createElement('input');
  bar.type='range';bar.min=['sharp','crop'].includes(key)?0:-100;bar.max=key==='crop'?80:100;bar.value=0;
  controls[key]=bar;bar.oninput=preview;
  label.append(bar);$('sliders').append(label);
}
function resetValues(){
  for(const bar of Object.values(controls)) bar.value=0;
  turns=0;$('clip').checked=false;$('preset').selectedIndex=0;
}
function render(source,small=false,plain=false) {
  const v=Object.fromEntries(Object.entries(controls).map(([k,b])=>[k,plain?0:Number(b.value)/100]));
  const w=source.naturalWidth||source.width,h=source.naturalHeight||source.height;
  const crop=1-v.crop, scale=small?Math.min(1,1280/(Math.max(w,h)*crop)):1;
  const W=Math.max(1,Math.round(w*scale*crop)),H=Math.max(1,Math.round(h*scale*crop));
  const c=document.createElement('canvas');
  const rotate=plain?0:turns;
  c.width=rotate%2?H:W; c.height=rotate%2?W:H;
  const ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.translate(c.width/2,c.height/2);ctx.rotate(rotate*Math.PI/2);
  ctx.drawImage(source,w*v.crop/2,h*v.crop/2,w*crop,h*crop,-W/2,-H/2,W,H);
  const pixels=ctx.getImageData(0,0,c.width,c.height),d=pixels.data;
  const gain=2**(v.exposure*2),tint=v.temp*50;
  const bins=small?[new Uint32Array(256),new Uint32Array(256),new Uint32Array(256)]:null;
  const base=v.sharp?d.slice():null,row=c.width*4;
  for(let i=0;i<d.length;i+=4) {
    const y=.2126*d[i]+.7152*d[i+1]+.0722*d[i+2];
    const offset=90*(v.shadow*(1-y/255)**2+v.light*(y/255)**2);
    const sharpen=base && i>=row && i<d.length-row && i%row && i%row<row-4;
    for(let channel=0;channel<3;channel++) {
      const j=i+channel;
      let x=y+(d[j]-y)*(1+v.saturation);
      if(sharpen) x+=v.sharp*(4*base[j]-base[j-4]-base[j+4]-base[j-row]-base[j+row])*.45;
      d[j]=(x*gain-128)*(1+v.contrast)+128+offset+tint*(1-channel);
      if(bins) bins[channel][d[j]]++;
    }
    if(small && !plain && $('clip').checked) {
      if(Math.max(d[i],d[i+1],d[i+2])>=254){d[i]=255;d[i+1]=d[i+2]=0;}
      else if(Math.max(d[i],d[i+1],d[i+2])<4){d[i]=d[i+1]=0;d[i+2]=255;}
    }
  }
  if(bins) {
    const graph=$('chart').getContext('2d');
    graph.clearRect(0,0,256,96);
    graph.globalCompositeOperation='lighter';
    bins.forEach((bin,k)=>{
      graph.fillStyle=['#df343490','#33e17b90','#4684ff90'][k];
      const max=Math.log1p(Math.max(...bin));
      bin.forEach((n,x)=>graph.fillRect(x,96,1,-94*Math.log1p(n)/max));
    });
  }
  ctx.putImageData(pixels,0,0);
  return c;
}
function preview() {
  cancelAnimationFrame(pending);
  pending=requestAnimationFrame(()=>{
    if(!original || $('editor').hidden) return;
    panel.classList.remove('magnified'); zoom=1;
    panel.replaceChildren(render(original,true));
  });
}
$('hist').onclick=$('edit').onclick=()=>{
  original ||= panel.querySelector('img,canvas');
  if(!original || (original instanceof HTMLImageElement && !original.naturalWidth)) { $('message').textContent='Espera a que cargue la imagen o revela el RAW.'; return; }
  $('message').textContent='';
  $('editor').hidden=!$('editor').hidden;
  if($('editor').hidden) panel.replaceChildren(original);
  else preview();
};
$('before').onclick=()=>{
  const before=$('before').textContent==='Ver original';
  $('before').textContent=before?'Ver edición':'Ver original';
  if(before)panel.replaceChildren(original);else preview();
};
$('clip').onchange=preview;
$('rotate').onclick=()=>{turns=(turns+1)%4;preview();};
$('reset').onclick=()=>{resetValues();preview();};
$('preset').onchange=e=>{
  const n=e.target.selectedIndex;resetValues();e.target.selectedIndex=n;
  if(n===1)controls.saturation.value=-100;
  if(n===2)controls.temp.value=38;
  if(n===3){controls.saturation.value=30;controls.contrast.value=18;}
  preview();
};
async function exportCopies(batch) {
  const list=batch?selectedItems().filter(p=>p.type==='jpg'):[current];
  const format=$('out').value.toLowerCase();
  $('save').disabled=$('batch-save').disabled=true;
  let count=0;
  try {
    for(const p of list) {
      const source=batch?await photoImage(p):original;
      const canvas=render(source);
      if(batch)source.close();
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,format==='jpg'?'image/jpeg':'image/'+format,.95));
      if(!blob) throw Error('No se pudo codificar la imagen.');
      if(!await ui.edited(p.id,new Uint8Array(await blob.arrayBuffer()),format))break;
      count++;
    }
    $('message').textContent=count+' copias exportadas';
  }catch(error){$('message').textContent=error.message;}
  finally{$('save').disabled=$('batch-save').disabled=false;}
}
$('save').onclick=()=>exportCopies(false);
$('batch-save').onclick=()=>exportCopies(true);
