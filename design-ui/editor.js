/* Build-time tool only. This file never enters the device bundle. */
'use strict';
const icons = JSON.parse(document.getElementById('icon-data').textContent);
const versions = p => [['current','Current','App source file'], ...p.suggestions.map(s=>[s.id,s.name,s.description])];
const $ = id => document.getElementById(id);
const storageKey = 'uptime-icon-drafts-v1';
const histories = new Map();
let provider = icons[0], version = 'current', tool = 'paint', color = '#a69aff';
let custom = {name:'untitled', width:16, pixels:Array(256).fill(null)}, connected = false;
let drafts = {}, stroke = null, cursor = [0,0], last = null;
const key = () => provider ? provider.id + '/' + version : 'custom';
const width = () => provider ? 16 : custom.width;
const validPixels = (value, size=256) => Array.isArray(value) && value.length === size && value.every(c => c === null || typeof c === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c));
function validateDrafts(value, knownOnly=true) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid drafts file.');
  for (const [name, pixels] of Object.entries(value)) {
    if (knownOnly && !icons.some(p => versions(p).some(([v]) => name === p.id + '/' + v)) || !validPixels(pixels)) throw Error('Invalid icon data. Import an editor JSON file or a 16 × 16 PNG.');
  }
  return value;
}
function notice(message) { $('notice').textContent = message; }
try {
  const saved = localStorage.getItem(storageKey);
  if (saved) drafts = validateDrafts(JSON.parse(saved),false);
  const drawing = localStorage.getItem(storageKey+'-custom');
  if(drawing) custom = validateCustom(JSON.parse(drawing));
} catch (error) { notice('Saved drafts could not be loaded. Use JSON export to keep a copy.'); }
function validateCustom(value) {
  if(!value || ![16,72].includes(value.width) || typeof value.name!=='string' || !validPixels(value.pixels,value.width*16)) throw Error('Invalid custom drawing.');
  return value;
}
const pixels = () => provider ? drafts[key()] || provider.variants[version] : custom.pixels;
function setPixels(values) { if(provider) drafts[key()]=values; else custom.pixels=values; }
const snapshot = () => ({width:width(),pixels:pixels().slice(),name:provider?undefined:custom.name});
function restore(value) { if(!provider){custom.width=value.width;custom.name=value.name;$('drawing-name').value=custom.name;}setPixels(value.pixels.slice()); }

function history() {
  if (!histories.has(key())) histories.set(key(), {undo: [], redo: []});
  return histories.get(key());
}
function persist() {
  try { localStorage.setItem(storageKey, JSON.stringify(drafts)); localStorage.setItem(storageKey+'-custom',JSON.stringify(custom)); notice('Saved in this browser.'); }
  catch (error) { notice('Browser storage is unavailable. Export JSON to keep your work.'); }
}
function commit(before) {
  if (JSON.stringify(before) === JSON.stringify(snapshot())) return;
  const h = history(); h.undo.push(before); if (h.undo.length > 80) h.undo.shift(); h.redo = [];
  persist(); render();
}
function setColor(value) {
  color = value.slice(0,7).toLowerCase(); $('color').value = color; $('hex').value = color;
  document.querySelectorAll('.swatch').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.color === color)));
}
function setTool(value) {
  tool = value;
  document.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
}
function paintCanvas(canvas, values) {
  const w=values.length/16;canvas.width=w;canvas.height=16;
  const ctx = canvas.getContext('2d'); ctx.clearRect(0,0,w,16);
  values.forEach((c,i) => { if(c) {ctx.fillStyle=c;ctx.fillRect(i%w,Math.floor(i/w),1,1);} });
}
function mini(values, label) {
  const c = document.createElement('canvas'); c.width = c.height = 16; c.setAttribute('aria-label',label); paintCanvas(c,values); return c;
}
function select(id, nextVersion = version) {
  endStroke(); provider = id==='custom' ? null : icons.find(p => p.id === id);
  version = provider && !provider.variants[nextVersion] ? 'current' : nextVersion;
  cursor=[0,0];
  $('title').textContent = provider ? provider.name : 'Custom drawing';
  $('custom-controls').hidden=!!provider; $('variants').hidden=!provider; $('reference').hidden=!provider;
  $('compare').hidden=!provider; $('suggestion-controls').hidden=!provider;
  $('suggestion-name').value=provider&&version!=='current'?version:'';
  $('save-file').textContent=provider?'Save as current':'Save drawing';
  $('reset').textContent=provider?'Reset this draft':'Clear drawing';
  $('custom-workspace').setAttribute('aria-pressed',String(!provider));
  $('drawing-name').value=custom.name;
  $('save-hint').textContent=provider ? 'Save as current writes src/images/'+provider.id+'.png. The app packages this file directly. Build and install to update the bar.' : 'Save drawing writes design-ui/output/custom/'+custom.name+'.png. These drawings are for development only.';
  if(provider){
    const reference=provider.reference;
    $('reference-image').hidden=!reference;$('reference-link').hidden=!reference;
    $('reference-label').textContent=reference?reference.label:'No reference added yet.';
    if(reference){$('reference-image').src=reference.image;$('reference-image').alt=reference.label;$('reference-link').href=reference.page;}
  }

  $('providers').replaceChildren(...icons.map(p => {
    const b = document.createElement('button'); b.setAttribute('aria-pressed',String(p === provider)); b.dataset.provider = p.id;
    b.append(mini(p.variants.current,p.name),document.createTextNode(p.name)); b.onclick = () => select(p.id); return b;
  }));
  $('variants').replaceChildren(...(provider?versions(provider):[]).map(([id,title,description]) => {
    const b = document.createElement('button'); b.className = 'variant'; b.dataset.version = id; b.setAttribute('aria-pressed',String(id === version));
    const label = document.createElement('span'), strong = document.createElement('strong'), small = document.createElement('small');
    strong.textContent = title; small.textContent = description; label.append(strong,small);
    b.append(mini(drafts[provider.id+'/'+id] || provider.variants[id],title),label); b.onclick = () => select(provider.id,id); return b;
  }));
  const colors = [...new Set(pixels().filter(Boolean).map(c=>c.slice(0,7)))];
  // Keep every color accessible in the picker; show a compact palette for painting.
  const palette = [...new Set([...colors, '#ffffff', '#98a4ad', '#182129'])].slice(0,12);
  $('swatches').replaceChildren(...palette.map(c => {
    const b = document.createElement('button'); b.className = 'swatch'; b.dataset.color = c; b.style.backgroundColor=c; b.title=c; b.setAttribute('aria-label','Paint '+c); b.onclick=()=>{setColor(c);setTool('paint');}; return b;
  }));
  setColor(colors[0] || '#ffffff'); render();
}
function render() {
  const values = pixels(), w=width(), canvas=$('grid');
  canvas.width=w*24;canvas.height=384;canvas.style.aspectRatio=w+'/16';
  document.body.classList.toggle('custom-wide',!provider&&w===72);
  canvas.setAttribute('aria-label',w+' by 16 pixel editor. Arrow keys move. Space paints. Delete erases.');
  const ctx = canvas.getContext('2d');
  values.forEach((c,i) => {
    const x=i%w,y=Math.floor(i/w);
    ctx.fillStyle=(x+y)%2?'#202e3b':'#182129';ctx.fillRect(x*24,y*24,24,24);
    if(c){ctx.fillStyle=c;ctx.fillRect(x*24,y*24,24,24);}
  });
  ctx.strokeStyle='#ffffff20';ctx.lineWidth=1;ctx.beginPath();
  for(let i=0;i<=w;i++){ctx.moveTo(i*24+.5,0);ctx.lineTo(i*24+.5,384);}
  for(let i=0;i<=16;i++){ctx.moveTo(0,i*24+.5);ctx.lineTo(w*24,i*24+.5);}ctx.stroke();
  if(document.activeElement===$('grid')){ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.strokeRect(cursor[0]*24+2,cursor[1]*24+2,20,20);}
  for(const [i,id] of ['actual','double','black'].entries()){paintCanvas($(id),values);$(id).style.width=w*[1,2,4][i]+'px';$(id).style.height=16*[1,2,4][i]+'px';}
  const bar=$('bar').getContext('2d');bar.fillStyle='#000';bar.fillRect(0,0,72,16);
  if($('backdrop').complete && $('backdrop').naturalWidth) bar.drawImage($('backdrop'),0,0);
  if(w===72){bar.fillStyle='#000';bar.fillRect(0,0,72,16);bar.drawImage($('actual'),0,0);}else{bar.fillStyle='#182129';bar.fillRect(48,0,24,16);bar.drawImage($('actual'),52,0);}
  if($('refresh').checked){bar.fillStyle='#409cff';bar.fillRect(69,2,3,3);}
  $('coordinates').textContent=w+' × 16 · transparent canvas';
  const thumb=document.querySelector('.variant[aria-pressed=true] canvas');if(thumb)paintCanvas(thumb,values);
  $('undo').disabled=!history().undo.length;$('redo').disabled=!history().redo.length;
}
function position(event) {
  const rect=$('grid').getBoundingClientRect();
  return [Math.max(0,Math.min(width()-1,Math.floor((event.clientX-rect.left)*width()/rect.width))),Math.max(0,Math.min(15,Math.floor((event.clientY-rect.top)*16/rect.height)))];
}
function apply(x,y,erase=false) {
  cursor=[x,y]; pixels()[y*width()+x]=erase || tool==='erase'?null:color;
}
function line(from,to,erase) {
  // Bresenham fills skipped pointer positions, even during fast diagonal drags.
  let [x,y]=from;const [tx,ty]=to, dx=Math.abs(tx-x),dy=-Math.abs(ty-y),sx=x<tx?1:-1,sy=y<ty?1:-1;let error=dx+dy;
  for(;;){apply(x,y,erase);if(x===tx&&y===ty)break;const twice=2*error;if(twice>=dy){error+=dy;x+=sx;}if(twice<=dx){error+=dx;y+=sy;}}
}
$('grid').onpointerdown=event=>{
  if(event.button!==0 && event.button!==2)return;
  event.preventDefault();$('grid').focus();const [x,y]=position(event);cursor=[x,y];
  if(tool==='pick'||event.altKey){const c=pixels()[y*width()+x];if(c){setColor(c);setTool('paint');}render();return;}
  stroke=snapshot();setPixels(stroke.pixels.slice());last=[x,y];
  $('grid').setPointerCapture(event.pointerId);apply(x,y,event.button===2);render();
};
$('grid').onpointermove=event=>{
  const p=position(event);$('coordinates').textContent=`Column ${p[0]+1} · Row ${p[1]+1}`;
  if(!stroke)return;line(last,p,!!(event.buttons&2));last=p;render();
};
function endStroke(){if(!stroke)return;const before=stroke;stroke=null;last=null;commit(before);}
$('grid').onpointerup=endStroke;$('grid').onpointercancel=endStroke;$('grid').onlostpointercapture=endStroke;
$('grid').oncontextmenu=event=>event.preventDefault();
$('grid').onfocus=render;$('grid').onblur=render;
$('grid').onkeydown=event=>{
  const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
  if(delta){event.preventDefault();cursor=cursor.map((n,i)=>Math.max(0,Math.min(i===0?width()-1:15,n+delta[i])));render();}
  if([' ','Delete','Backspace'].includes(event.key)){event.preventDefault();const before=snapshot();setPixels(before.pixels.slice());if(tool==='pick'&&event.key===' '){const c=before.pixels[cursor[1]*width()+cursor[0]];if(c)setColor(c);}else apply(...cursor,event.key!==' ');commit(before);render();}
};
function travel(direction){endStroke();const h=history(),from=h[direction],to=h[direction==='undo'?'redo':'undo'];if(!from.length)return;to.push(snapshot());restore(from.pop());persist();render();}
$('undo').onclick=()=>travel('undo');$('redo').onclick=()=>travel('redo');
document.onkeydown=event=>{if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'&&!['INPUT','TEXTAREA'].includes(event.target.tagName)){event.preventDefault();travel(event.shiftKey?'redo':'undo');}};
$('tools').onclick=event=>{const b=event.target.closest('[data-tool]');if(b)setTool(b.dataset.tool);};
$('color').oninput=event=>setColor(event.target.value);
$('hex').onchange=event=>{if(/^#[0-9a-f]{6}$/i.test(event.target.value))setColor(event.target.value);else{event.target.value=color;notice('Use a six-digit hex color, such as #62d9b8.');}};
$('refresh').onchange=render;$('backdrop').onload=render;
$('reset').onclick=()=>{endStroke();const before=snapshot();if(provider)delete drafts[key()];else custom.pixels=Array(width()*16).fill(null);commit(before);notice('Reset this draft. Undo can restore your edits.');};
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
$('export-png').onclick=()=>{let name;try{name=(provider?provider.id:validName(custom.name))+'.png';}catch(error){notice(error.message);return;}$('actual').toBlob(blob=>{download(blob,name);notice('Exported '+name+' — transparent background.');},'image/png');};
$('export-json').onclick=()=>download(new Blob([JSON.stringify({format:'uptime-icon-drafts',version:1,drafts,custom},null,2)],{type:'application/json'}),'uptime-icon-drafts.json');
$('import').onclick=()=>$('file').click();
$('file').onchange=async event=>{
  const file=event.target.files[0];if(!file)return;endStroke();
  const targetProvider=provider?.id??'custom',targetVersion=version;
  try{
    if(file.name.toLowerCase().endsWith('.json')){
      const project=JSON.parse(await file.text());
      if(project.format!=='uptime-icon-drafts'||project.version!==1)throw Error('Choose a JSON file exported by this editor.');
      const imported=validateDrafts(project.drafts);
      if(project.custom)validateCustom(project.custom);
      // Merge each imported draft with its own undo step; keep all other work.
      for(const [name,values] of Object.entries(imported)){
        const [id,v]=name.split('/'),original=drafts[name]||icons.find(p=>p.id===id).variants[v];
        const h=histories.get(name)||{undo:[],redo:[]};h.undo.push({width:16,pixels:original.slice()});h.redo=[];histories.set(name,h);drafts[name]=values.slice();
      }
      if(project.custom){const h=histories.get('custom')||{undo:[],redo:[]};h.undo.push({...custom,pixels:custom.pixels.slice()});h.redo=[];histories.set('custom',h);custom=project.custom;}
      persist();select(provider?.id??'custom');notice('Imported drafts. Undo is available for each changed icon.');
    }else{
      const bitmap=await createImageBitmap(file);
      try{
        if(bitmap.height!==16 || !(targetProvider==='custom'?[16,72]:[16]).includes(bitmap.width))throw Error('Provider PNGs must be exactly 16 × 16 pixels. Custom drawings can also be 72 × 16. Your draft was not changed.');
        const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=16;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);
        const rgba=ctx.getImageData(0,0,bitmap.width,16).data,values=[];
        for(let i=0;i<rgba.length;i+=4)values.push(rgba[i+3]?'#'+Array.from(rgba.slice(i,i+4)).map(n=>n.toString(16).padStart(2,'0')).join(''):null);
        select(targetProvider,targetVersion);const before=snapshot();if(!provider){custom.width=bitmap.width;custom.name=file.name.replace(/\.png$/i,'');}setPixels(values);commit(before);select(targetProvider);notice('Imported '+file.name+'. Undo can restore your previous draft.');
      }finally{bitmap.close();}
    }
  }catch(error){notice(error.message);}
  event.target.value='';
};
function compare(){
  const grid=$('comparison'),columns=new Map([['current','Current']]);
  for(const p of icons)for(const item of p.suggestions)columns.set(item.id,item.name);
  grid.style.gridTemplateColumns='100px repeat('+columns.size+', minmax(70px,1fr))';
  for(const label of ['',...columns.values()]){const d=document.createElement('div');d.textContent=label;d.className='compare-label';grid.append(d);}
  for(const p of icons){
    const label=document.createElement('div');label.className='rowlabel';label.textContent=p.name;grid.append(label);
    for(const id of columns.keys()){
      const cell=document.createElement('div');
      if(p.variants[id])cell.append(mini(p.variants[id],p.name+' '+id));else cell.textContent='—';
      grid.append(cell);
    }
  }
}
select(provider.id);compare();
connectFiles();

function validName(name) {
  if(!/^[\p{L}\p{N}_][\p{L}\p{N}_ .-]{0,63}$/u.test(name)||name.includes('..')||/[. ]$/.test(name)) throw Error('Use 1–64 letters, numbers, spaces, dots, hyphens or underscores. No paths.');
  return name;
}
async function api(path, data) {
  const response=await fetch(path,data ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {cache:'no-store'});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'File request failed.');
  return result;
}
async function listCustom() {
  const names=await api('/api/custom'),selected=$('custom-files').value;
  $('custom-files').replaceChildren(new Option(names.length?'Choose a drawing':'No drawings yet',''),...names.map(name=>new Option(name+'.png',name)));
  if(names.includes(selected))$('custom-files').value=selected;
  $('load-custom').disabled=!$('custom-files').value;
}
async function connectFiles() {
  if(!['http:','https:'].includes(location.protocol))return;
  try {
    const catalog=await api('/api/catalog');
    const selected=provider?.id??'custom';
    icons.splice(0,icons.length,...catalog);
    connected=true;$('save-file').disabled=false;$('save-suggestion').disabled=false;
    $('file-mode').textContent='Connected to local files. Saving does not install the app.';
    select(selected==='custom'||icons.some(p=>p.id===selected)?selected:icons[0].id);$('comparison').replaceChildren();compare();await listCustom();
  }catch(error){notice('Could not load local files: '+error.message+' PNG export still works.');}
}
$('custom-workspace').onclick=()=>{select('custom');if(connected)listCustom().catch(error=>notice(error.message));};
$('drawing-name').oninput=event=>{custom.name=event.target.value;persist();$('save-hint').textContent='Save drawing writes design-ui/output/custom/'+custom.name+'.png. These drawings are for development only.';};
function newDrawing(w) {
  endStroke();custom={name:'untitled',width:w,pixels:Array(w*16).fill(null)};histories.delete('custom');persist();select('custom');setTool('paint');
}
$('new-icon').onclick=()=>newDrawing(16);$('new-screen').onclick=()=>newDrawing(72);
$('save-file').onclick=async()=>{
  endStroke();const id=provider?.id,values=snapshot();
  try {
    const name=id||validName(custom.name);$('save-file').disabled=true;
    const saved=await api('/api/'+(id?'current/':'custom/')+encodeURIComponent(name),{width:values.width,height:16,pixels:values.pixels});
    if(id){
      icons.find(p=>p.id===id).variants.current=values.pixels.slice();
      if(JSON.stringify(drafts[id+'/current'])===JSON.stringify(values.pixels))delete drafts[id+'/current'];
      persist();$('comparison').replaceChildren();compare();
      // Keep edits made while the file request was pending.
      select(provider?.id??'custom');
    }else {await listCustom();$('custom-files').value=name;$('load-custom').disabled=false;}
    notice('Saved '+saved.saved);
  }catch(error){notice(error.message);}
  finally{$('save-file').disabled=!connected;}
};
$('custom-files').onchange=$('load-custom').onclick=async()=>{
  $('load-custom').disabled=!$('custom-files').value;
  const name=$('custom-files').value;if(!name)return;
  try{
    const data=await api('/api/custom/'+encodeURIComponent(name));
    if(provider||$('custom-files').value!==name)return;
    endStroke();custom=validateCustom({name,width:data.width,pixels:data.pixels});histories.delete('custom');persist();select('custom');notice('Loaded custom/'+name+'.png');
  }catch(error){notice(error.message);}
};

$('blank-suggestion').onclick=()=>{
  endStroke();const before=snapshot();setPixels(Array(256).fill(null));commit(before);$('suggestion-name').value='';setTool('paint');notice('Blank draft. Name it and save it as a suggestion.');
};
$('save-suggestion').onclick=async()=>{
  endStroke();const id=provider.id,fromVersion=version,values=snapshot();
  try{
    const name=validName($('suggestion-name').value);
    if(name==='current')throw Error('Choose a suggestion name other than current.');
    $('save-suggestion').disabled=true;
    const saved=await api('/api/suggestions/'+encodeURIComponent(id)+'/'+encodeURIComponent(name),{width:16,height:16,pixels:values.pixels});
    if(JSON.stringify(drafts[id+'/'+fromVersion])===JSON.stringify(values.pixels))delete drafts[id+'/'+fromVersion];
    persist();await connectFiles();
    if(provider?.id===id)select(id,name);
    notice('Saved '+saved.saved+'. Current logo unchanged.');
  }catch(error){notice(error.message);}
  finally{$('save-suggestion').disabled=!connected;}
};
