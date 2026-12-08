import {SOFA_ROOM_PROTOCOL,normalizeSofaConfiguration,configurationSearch,parseSofaRoomPayload} from './room-state.js';

const ORIGIN=location.origin,SOFA_ROOT=new URL('/somass/sofa/',ORIGIN),MAX_BYTES=96*1024*1024;
let exportFrame=null,frameReady=null,exportQueue=Promise.resolve();
const waiting=new Map(),cache=new Map();let cacheBytes=0;
const token=()=>crypto.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const humanError=message=>new Error(message||'Koltuk hazırlanamadı. Lütfen yeniden deneyin.');
function loadExportFrame(){
  if(frameReady)return frameReady;
  frameReady=new Promise((resolve,reject)=>{
    exportFrame=document.createElement('iframe');exportFrame.hidden=true;exportFrame.title='Koltuk modelini hazırlama';exportFrame.setAttribute('aria-hidden','true');
    const timer=setTimeout(()=>{frameReady=null;exportFrame?.remove();exportFrame=null;reject(humanError('Koltuk bağlantısı yüklenemedi. İnternet bağlantını kontrol edip yeniden dene.'));},45000);
    exportFrame._ready=()=>{clearTimeout(timer);resolve();};
    exportFrame.src=new URL('room-export.html?v=room-bridge-1',SOFA_ROOT).href;document.body.append(exportFrame);
  });
  return frameReady;
}
window.addEventListener('message',event=>{
  if(event.origin!==ORIGIN||event.source!==exportFrame?.contentWindow||event.data?.protocol!==SOFA_ROOM_PROTOCOL)return;
  const data=event.data;
  if(data.type==='somass-sofa-room:ready'){exportFrame?._ready?.();return;}
  const pending=waiting.get(data.requestId);if(!pending)return;
  if(data.type==='somass-sofa-room:error'){clearTimeout(pending.timer);waiting.delete(data.requestId);pending.reject(humanError(typeof data.message==='string'?data.message.slice(0,300):null));return;}
  if(data.type!=='somass-sofa-room:result')return;
  clearTimeout(pending.timer);waiting.delete(data.requestId);
  try{
    const configuration=normalizeSofaConfiguration(data.configuration),dimensionsCm=data.dimensionsCm;
    if(!(data.buffer instanceof ArrayBuffer)||data.buffer.byteLength<28||data.buffer.byteLength>128*1024*1024)throw humanError();
    if(!dimensionsCm||!['width','depth','height'].every(key=>Number.isFinite(dimensionsCm[key])&&dimensionsCm[key]>0&&dimensionsCm[key]<=2500))throw humanError('Koltuk ölçüleri doğrulanamadı.');
    const labels={};for(const key of ['body','backFabric','accent','wood'])if(typeof data.labels?.[key]==='string')labels[key]=data.labels[key].slice(0,200);
    pending.resolve({configuration,dimensionsCm:{width:dimensionsCm.width,depth:dimensionsCm.depth,height:dimensionsCm.height},buffer:data.buffer,summary:typeof data.summary==='string'?data.summary.slice(0,200):'SOFF · Tasarladığın koltuk',labels});
  }catch(error){pending.reject(error);}
});
function remember(key,result){
  if(result.buffer.byteLength>MAX_BYTES)return;
  if(cache.has(key)){cacheBytes-=cache.get(key).buffer.byteLength;cache.delete(key);}
  while(cache.size&&(cache.size>=4||cacheBytes+result.buffer.byteLength>MAX_BYTES)){const oldest=cache.keys().next().value;cacheBytes-=cache.get(oldest).buffer.byteLength;cache.delete(oldest);}
  cache.set(key,result);cacheBytes+=result.buffer.byteLength;
}
async function exportConfiguration(configuration){
  await loadExportFrame();
  return new Promise((resolve,reject)=>{
    const requestId='model-'+token(),timer=setTimeout(()=>{waiting.delete(requestId);exportFrame?.remove();exportFrame=null;frameReady=null;reject(humanError('Koltuk hazırlanması beklenenden uzun sürdü. Yeniden deneyebilirsin.'));},120000);
    waiting.set(requestId,{resolve,reject,timer});
    exportFrame.contentWindow.postMessage({type:'somass-sofa-room:request',protocol:SOFA_ROOM_PROTOCOL,requestId,configuration},ORIGIN);
  });
}
const inFlight=new Map();
function request(input,{refresh=false}={}){
  let configuration;try{configuration=normalizeSofaConfiguration(input);}catch(error){return Promise.reject(error);}
  const key=JSON.stringify(configuration);
  if(refresh&&cache.has(key)){cacheBytes-=cache.get(key).buffer.byteLength;cache.delete(key);}
  if(cache.has(key)){const result=cache.get(key);cache.delete(key);cache.set(key,result);return Promise.resolve(result);}
  if(inFlight.has(key))return inFlight.get(key);
  const job=exportQueue.catch(()=>{}).then(()=>exportConfiguration(configuration)).then(result=>{remember(key,result);const canonical=JSON.stringify(result.configuration);if(canonical!==key)remember(canonical,result);return result;}).finally(()=>inFlight.delete(key));
  exportQueue=job.catch(()=>{});inFlight.set(key,job);return job;
}
window.SomassSofaRoomService={version:1,request};
window.dispatchEvent(new CustomEvent('somass-sofa-service-ready'));

// The controller's public event name is intentionally independent of the model service.
const host=window.SomassRoomSofaHost||await new Promise(resolve=>window.addEventListener('somass-room-sofa-host-ready',()=>resolve(window.SomassRoomSofaHost),{once:true}));
const mount=document.getElementById('somass-planner-v2')||document.body;
const actions=document.createElement('div');actions.className='sp-sofa-actions';
actions.innerHTML='<button type="button" class="sp-sofa-add">Koltuk ekle</button><p class="sp-sofa-model-status" role="status" aria-live="polite"></p><button type="button" class="sp-sofa-retry" hidden>Koltuk modelini yeniden yükle</button>';
const controls=mount.querySelector('.sp-controls');(controls||mount).append(actions);
const addButton=actions.querySelector('.sp-sofa-add'),modelStatus=actions.querySelector('.sp-sofa-model-status'),retryButton=actions.querySelector('.sp-sofa-retry');
const modelStates=new Map();
window.addEventListener('somass-room-sofa-model',event=>{
  const {key,status,message}=event.detail||{};if(typeof key!=='string')return;if(status==='removed')modelStates.delete(key);else modelStates.set(key,{status,message});updateModelStatus();
});
function updateModelStatus(){
  const selected=host.getSelectedSofa(),selectedStatus=selected&&modelStates.get(selected.key),loading=[...modelStates.values()].filter(value=>value.status==='loading').length;
  modelStatus.textContent=selectedStatus?.status==='error'?selectedStatus.message:loading?'Koltuk modeli hazırlanıyor…':'';
  retryButton.hidden=selectedStatus?.status!=='error';retryButton.onclick=()=>window.SomassSofaRoomModels?.retry(selected.key);
}
window.addEventListener('somass-room-sofa-selection',()=>{addButton.disabled=!host.getState().canAdd;updateModelStatus();});

const dialog=document.createElement('dialog');dialog.className='sp-sofa-dialog';dialog.setAttribute('aria-labelledby','sp-sofa-dialog-title');
dialog.innerHTML='<div class="sp-sofa-dialog-head"><div><h2 id="sp-sofa-dialog-title">Koltuğunu tasarla</h2><p class="sp-sofa-room-name"></p></div><button type="button" class="sp-sofa-close">Kapat</button></div><p class="sp-sofa-transfer-status" role="status" aria-live="polite"></p><div class="sp-sofa-editor-host"></div>';
document.body.append(dialog);
let editor=null,editSelection=null,editorGeneration=0,committing=false,imported=null,incomingGeneration=0,incomingBusy=false;
const transferStatus=dialog.querySelector('.sp-sofa-transfer-status');
function closeEditor(){editorGeneration++;committing=false;editor?.remove();editor=null;if(dialog.open)dialog.close();transferStatus.textContent='';addButton.focus();}
dialog.querySelector('.sp-sofa-close').addEventListener('click',closeEditor);
dialog.addEventListener('cancel',event=>{event.preventDefault();closeEditor();});
function openEditor(selection=null){
  if(!selection&&!host.getState().canAdd){modelStatus.textContent='Bir odaya en fazla 35 ürün yerleştirilebilir.';return;}
  editorGeneration++;editSelection=selection;committing=false;transferStatus.textContent='';
  editor?.remove();editor=document.createElement('iframe');editor.title='SOFF · Koltuğunu tasarla';editor.allow='';
  const url=new URL('index.html',SOFA_ROOT);url.search=selection?configurationSearch(selection.record.configuration):'';url.searchParams.set('roomPlanner','1');
  editor.src=url.href;dialog.querySelector('.sp-sofa-editor-host').append(editor);
  dialog.querySelector('h2').textContent=selection?'Koltuğunu düzenle':'Koltuğunu tasarla';dialog.querySelector('.sp-sofa-room-name').textContent=host.currentRoomName()+' odası için';
  if(!dialog.open)dialog.showModal();
}
addButton.addEventListener('click',()=>openEditor());host.setEditor(openEditor);
function recordFrom(result){
  const labels=result.labels||{},fabric=labels.backFabric&&labels.backFabric!==labels.body?[labels.body,labels.backFabric].filter(Boolean).join(' / '):labels.body;
  return{version:1,configuration:result.configuration,dimensionsCm:result.dimensionsCm,summary:{name:result.summary,...(fabric?{fabricLabel:fabric}:{}),...(labels.wood?{woodLabel:labels.wood}:{})},source:'somass-sofa-v1'};
}
window.addEventListener('message',async event=>{
  if(event.origin!==ORIGIN||event.source!==editor?.contentWindow||event.data?.type!=='somass-sofa-room:place'||event.data?.protocol!==SOFA_ROOM_PROTOCOL||!dialog.open||committing)return;
  const source=event.source,requestId=event.data.requestId,version=editorGeneration,destination=host.getState().roomId;
  if(typeof requestId!=='string'||!/^[A-Za-z0-9._:-]{1,96}$/.test(requestId))return;
  committing=true;transferStatus.textContent='Koltuğun ölçüleri ve malzemeleri hazırlanıyor…';
  try{
    const result=await request(event.data.configuration);
    if(version!==editorGeneration||!dialog.open)return;
    if(host.getState().roomId!==destination)throw humanError('Oda değişti. Koltuğu istediğin odada yeniden yerleştir.');
    const outcome=editSelection?host.update(editSelection.key,recordFrom(result)):host.add(recordFrom(result));
    if(!outcome.ok)throw humanError(outcome.message);
    source.postMessage({type:'somass-sofa-room:placed',protocol:SOFA_ROOM_PROTOCOL,requestId},ORIGIN);closeEditor();
  }catch(error){
    if(version!==editorGeneration)return;
    console.warn('SO-MASS sofa placement:',error);transferStatus.textContent=error.message||'Koltuk odaya eklenemedi.';
    source.postMessage({type:'somass-sofa-room:placement-error',protocol:SOFA_ROOM_PROTOCOL,requestId,message:transferStatus.textContent},ORIGIN);committing=false;
  }
});

function incomingSelection(){
  incomingGeneration++;incomingBusy=false;imported=null;incoming.hidden=true;
  incoming.querySelector('.sp-sofa-incoming-add').disabled=false;incoming.querySelector('.sp-sofa-incoming-status').textContent='';
  if(!location.hash.startsWith('#sofa='))return;
  try{
    if(location.hash.length>250000)throw humanError('Koltuk bağlantısı çok büyük.');
    imported=parseSofaRoomPayload(JSON.parse(decodeURIComponent(location.hash.slice(6))));showIncoming();
  }catch(error){modelStatus.textContent='Koltuk seçimi açılamadı. Sofa Configurator’dan yeniden gönderebilirsin.';}
}
const incoming=document.createElement('section');incoming.className='sp-sofa-incoming';incoming.hidden=true;
incoming.innerHTML='<div><strong>Koltuğun hazır</strong><p>İstediğin odayı açıp koltuğunu bu odaya ekle.</p></div><button type="button" class="sp-sofa-incoming-add">Bu odaya ekle</button><button type="button" class="sp-sofa-incoming-cancel">Vazgeç</button><p class="sp-sofa-incoming-status" role="status" aria-live="polite"></p>';
(controls||mount).insertAdjacentElement('afterend',incoming);
function showIncoming(){incoming.hidden=false;}
function clearIncoming(){incomingGeneration++;incomingBusy=false;imported=null;incoming.hidden=true;incoming.querySelector('.sp-sofa-incoming-add').disabled=false;if(location.hash.startsWith('#sofa='))history.replaceState(history.state,'',location.pathname+location.search);}
incoming.querySelector('.sp-sofa-incoming-cancel').addEventListener('click',clearIncoming);
incoming.querySelector('.sp-sofa-incoming-add').addEventListener('click',async()=>{
  if(!imported||incomingBusy)return;const generation=incomingGeneration,button=incoming.querySelector('.sp-sofa-incoming-add'),status=incoming.querySelector('.sp-sofa-incoming-status'),roomId=host.getState().roomId;incomingBusy=true;button.disabled=true;status.textContent='Koltuk hazırlanıyor…';
  try{
    const configuration=imported,result=await request(configuration);if(generation!==incomingGeneration||imported!==configuration)return;
    if(host.getState().roomId!==roomId)throw humanError('Oda değişti. Koltuğu bu odaya eklemek için yeniden seç.');
    const outcome=host.add(recordFrom(result));if(!outcome.ok)throw humanError(outcome.message);clearIncoming();
  }catch(error){if(generation===incomingGeneration)status.textContent=error.message||'Koltuk eklenemedi.';}finally{if(generation===incomingGeneration){incomingBusy=false;button.disabled=false;}}
});
window.addEventListener('hashchange',incomingSelection);incomingSelection();
