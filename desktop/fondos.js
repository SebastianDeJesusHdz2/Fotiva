'use strict';

// Hay una sola imagen visible. La anterior se libera al completar la sustitución.
const wall = document.createElement('img');
wall.className='wall';
wall.hidden=true;
wall.alt='';
wall.decoding='async';
document.body.prepend(wall);
const opacityControl=$('opacity');
const wallButton=$('background');
let changingWall=false;
let intensityTimer;

function intensity(value) {
  opacityControl.value=value;
  wall.style.opacity=Number(opacityControl.value)/100;
  $('wall-value').textContent=opacityControl.value+' %';
}

function displayWall(enabled) {
  wall.hidden=!enabled;
  document.body.classList.toggle('with-wall',enabled);
  $('wall-intensity').hidden=!enabled;
  $('toggle-wall').textContent=enabled?'Ocultar fondo':'Mostrar fondo';
}

async function changeWall(action) {
  if(changingWall) return;
  changingWall=true;
  try {
    let result=await ui.wall(action);
    if (!result) return;
    if (action==='initial') intensity(result.opacity ?? localStorage.opacity ?? 32);
    if (result.empty && action!=='next' && localStorage.wall?.startsWith('data:image/jpeg;base64,')) {
      const data=atob(localStorage.wall.split(',')[1]);
      result={bytes:Uint8Array.from(data,c=>c.charCodeAt(0)),name:'Fondo anterior',count:1};
      if (action==='initial' && localStorage.hiddenWall==='1') return;
      localStorage.hiddenWall='0';
    }
    if (result.empty && action!=='initial') {
      result=await ui.wall('file');
      if (!result) return;
    }
    if (result.hidden || result.empty) {
      displayWall(false);
      return;
    }
    const url=URL.createObjectURL(new Blob([result.bytes]));
    try {
      const incoming=new Image();
      incoming.src=url;
      await incoming.decode();
      const previous=wall.src;
      wall.src=url;
      if (previous) URL.revokeObjectURL(previous);
      $('wall-count').textContent=result.name+' · '+result.count+' disponibles';
      wallButton.title='Cambiar fondo · '+result.name+' · Ctrl+B';
      if(action!=='initial' && Number(opacityControl.value)===0) {
        intensity(32);
        await ui.wall('opacity',32);
      }
      displayWall(true);
    } catch (error) {
      if(wall.src!==url) URL.revokeObjectURL(url);
      throw error;
    }
  } catch(error) {
    notice(error.message || 'No se pudo abrir la imagen. Elige otro fondo.',true);
  } finally {changingWall=false;}
}
wallButton.onclick=()=>changeWall(wall.hidden?'show':'next');
$('wall-settings').onclick=()=>$('wall-options').showModal();
$('toggle-wall').onclick=()=>changeWall(wall.hidden?'show':'hide');
for(const action of ['folder','file','auto']) $('wall-'+action).onclick=async()=>{
  $('wall-options').close();
  await changeWall(action);
};
wallButton.oncontextmenu=e=>{e.preventDefault();changeWall(wall.hidden?'show':'hide');};
opacityControl.oninput=()=>{
  intensity(opacityControl.value);
  clearTimeout(intensityTimer);
  intensityTimer=setTimeout(()=>ui.wall('opacity',Number(opacityControl.value)).catch(e=>notice(e.message,true)),180);
};
document.addEventListener('keydown',event=>{
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='b' && !event.repeat) {
    event.preventDefault();
    wallButton.click();
  }
});
changeWall('initial');
