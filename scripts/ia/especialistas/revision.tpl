<!doctype html>
<html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<title>TACV · Investigación 3D</title>
<style>
*{box-sizing:border-box}body{background:#080e15;color:#edf5ff;font:15px/1.45 system-ui;margin:auto;padding:20px;max-width:1100px}
h1{font-size:23px;margin:6px 0}p{color:#afc5d9}small{color:#76dec0;font-weight:bold;letter-spacing:.12em}
main{display:grid;grid-template-columns:1.75fr 1fr;gap:22px;margin:16px 0}aside{background:#101c2a;padding:18px;border-radius:12px}
canvas{width:100%;background:black;display:block;max-height:72vh;object-fit:contain}
label{display:block;padding:5px 0}input{accent-color:#70dfbf}nav{display:flex;align-items:center;gap:8px;margin-top:8px}
input[type=range]{flex:1;min-width:50px}button{background:#1b3042;color:white;border:1px solid #355169;padding:7px;border-radius:6px;min-width:34px;cursor:pointer}
button.on{border-color:#74f8d4;color:#74f8d4}#jumps{display:flex;flex-wrap:wrap;gap:4px;max-height:200px;overflow:auto}
#warning{color:#ffd69e;background:#322419;padding:10px;border-radius:7px}footer{font-size:12px;color:#9bb0cb}
@media(max-width:760px){main{grid-template-columns:1fr}body{padding:12px}}
</style>
<small>TACV &nbsp; / &nbsp; INVESTIGACIÓN</small>
<h1>TACV · Lectura por especialistas</h1>
<div id="warning">Investigación experimental. Puede omitir lesiones y marcar tejido sano. Sin uso clínico.</div>
<main><section><canvas id="scan"></canvas>
<nav><button id="prev" aria-label="Anterior">‹</button><input type="range" min="1" id="slide" aria-label="Corte"><output id="counter"></output><button id="next" aria-label="Siguiente">›</button></nav>
<p>Vista axial LPS · Ventana fija 100 / 40 UH · Usa las flechas para cambiar de corte.</p></section>
<aside><strong>Capas independientes</strong><div id="layers"></div><p id="shift"></p>
<label style="color:#41f3df" id="refLabel"><input type="checkbox" id="truth"> Referencia de las capas visibles</label>
<p id="caption"></p><div id="jumps"></div><p id="status" role="status"></p></aside></main>
<footer>Este archivo contiene imágenes. Solo investigación. Las marcas de infarto y hemorragia pueden superponerse. Una capa sin marcas no descarta lesiones. Fuentes de entrenamiento y referencia · BHSD, BleedScene3D y AISD.</footer>
<script>
'use strict';
const data=/*PAYLOAD*/null;
const $=id=>document.getElementById(id);
const labels=['',...data.names];
const palette={ventriculos:[137,163,250],linea_media:[207,174,252],sangre:[255,116,116],
 infarto_visible:[255,185,75],agudo:[255,224,116],remoto:[115,211,141]};
const colors=[null,...data.keys.map(k=>palette[k])];
const enabled=[false,...data.keys.map(k=>['sangre','infarto_visible'].includes(k))];
$('shift').textContent='Desviación · baja fiabilidad · '+data.shift+'. Sin medición en mm.';
const ctx=$('scan').getContext('2d',{willReadFrequently:true});
const n=data.slices.length;
let z=Math.max(0,data.flags.findIndex(a=>a.some(k=>enabled[k]))),seq=0;
$('slide').max=n;
$('refLabel').hidden=!data.ref;
if(!data.ref)$('refLabel').style.display='none';
labels.slice(1).forEach((name,k)=>{
 const i=k+1, lab=document.createElement('label'),box=document.createElement('input');
 lab.style.color='rgb('+colors[i]+')';
 box.type='checkbox';box.checked=enabled[i];box.onchange=()=>{enabled[i]=box.checked;refresh()};
 lab.append(box,' '+name);$('layers').append(lab);
});
function refresh(){
 const shown=data.flags.flatMap((a,i)=>a.some(k=>enabled[k])?[i]:[]);
 $('caption').textContent='Cortes marcados con las capas visibles ('+shown.length+')';
 $('jumps').replaceChildren(...shown.map(i=>{
  const b=document.createElement('button');b.textContent=i+1;b.onclick=()=>go(i);return b;
 }));go(z);
}
function go(i){
 z=Math.min(Math.max(0,i),n-1);const current=++seq;
 $('slide').value=z+1;$('counter').textContent=(z+1)+' / '+n;
 $('prev').disabled=!z;$('next').disabled=z===n-1;
 for(const b of $('jumps').children)b.classList.toggle('on',Number(b.textContent)===z+1);
 ctx.clearRect(0,0,$('scan').width,$('scan').height);
 const im=new Image();
 im.onload=()=>{
  if(seq!==current)return;
  const w=$('scan').width=im.width,h=$('scan').height=im.height;
  ctx.drawImage(im,0,0);const raw=ctx.getImageData(0,0,w,h),a=raw.data;
  const out=ctx.createImageData(w,h);
  const visible=enabled.reduce((bits,on,i)=>on?bits|(1<<(i-1)):bits,0);
  const table=Array.from({length:64},(_,v)=>enabled.flatMap((on,i)=>on&&(v&(1<<(i-1)))?[i]:[]));
  for(let k=0;k<a.length;k+=4){
   const x=k/4%w,y=Math.floor(k/4/w), ids=table[a[k+1]];
   const edge=(c,bit)=>!x||x===w-1||!y||y===h-1||[-4,4,-4*w,4*w].some(s=>!(a[k+c+s]&bit));
   const t=$('truth').checked&&table[a[k+2]].some(i=>edge(2,1<<(i-1)));
   const p=ids[Math.floor((x+y)/3)%ids.length],alpha=p?(edge(1,1<<(p-1))?1:.30):0;
   for(let j=0;j<3;j++)out.data[k+j]=t?[65,243,223][j]:alpha?colors[p][j]*alpha+a[k]*(1-alpha):a[k];
   out.data[k+3]=255;
  }
  ctx.putImageData(out,0,0);
  $('status').textContent=$('truth').checked?((data.annotated[z]&visible)?'Con anotación de referencia.':'Sin anotación para las capas visibles.'):'';
 };im.src='data:image/png;base64,'+data.slices[z];
}
$('truth').onchange=()=>go(z);$('prev').onclick=()=>go(z-1);$('next').onclick=()=>go(z+1);
$('slide').oninput=e=>go(+e.target.value-1);
document.onkeydown=e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();go(z+(e.key==='ArrowLeft'?-1:1))}};
refresh();
</script></html>
