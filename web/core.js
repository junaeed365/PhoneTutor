'use strict';
const $ = selector => document.querySelector(selector);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const uid = () => globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
const idAttr = id => 'data-id="' + escapeHtml(id) + '"';
const paths = {
  book:'M3 5c3-1 6 0 9 2v14c-3-2-6-3-9-2z M21 5c-3-1-6 0-9 2v14c3-2 6-3 9-2z',
  today:'M3 11 12 3l9 8 M5 10v10h5v-6h4v6h5V10',
  planner:'M4 5h16v16H4z M8 3v4m8-4v4M4 10h16m-12 4h2m4 0h2',
  library:'M3 4h4v16H3z M9 4h4v16H9z M15 6l4-1 3 14-4 1z',
  tutor:'M4 4h16v12H9l-5 4z M9 10h.1m3.9 0h.1m3.9 0h.1',
  settings:'M4 7h5m4 0h7M4 17h9m4 0h3 M9 4v6h4V4z M13 14v6h4v-6z',
  sun:'M9 12a3 3 0 1 0 6 0 3 3 0 0 0-6 0m3-9v2m0 14v2M3 12h2m14 0h2M5.5 5.5 7 7m10 10 1.5 1.5m0-13L17 7M7 17l-1.5 1.5',
  spark:'M12 2c1.1 6.3 3.5 8.9 10 10-6.5 1.1-8.9 3.7-10 10-1.1-6.3-3.7-8.9-10-10 6.3-1.1 8.9-3.7 10-10z',
  plus:'M12 5v14M5 12h14',arrow:'M5 12h14m-6-6 6 6-6 6',next:'m9 5 7 7-7 7',back:'m15 5-7 7 7 7',close:'m6 6 12 12m0-12L6 18',check:'m4 12 5 5L20 6',
  clock:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0m9-5v6l4 2',
  target:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0m5 0a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  classroom:'M3 4h18v13H3z M8 21l4-4 4 4 M7 8h10m-10 4h6',
  link:'m10 8 2-2a4 4 0 0 1 6 6l-3 3m-1 1-2 2a4 4 0 0 1-6-6l3-3m0 6 6-6',
  file:'M5 3h9l5 5v13H5z M14 3v6h5M8 13h8m-8 4h6',
  pencil:'m4 16 11-11 4 4L8 20l-5 1z M12 8l4 4',bell:'M5 16h14l-2-3V9a5 5 0 0 0-10 0v4z M10 19a2 2 0 0 0 4 0',
  list:'M8 6h12M8 12h12M8 18h12M3 6h.1M3 12h.1M3 18h.1',lock:'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3',
  upload:'M12 16V3m-5 5 5-5 5 5 M4 16v5h16v-5',leaf:'M4 18C1 10 7 4 21 3c0 13-6 18-15 15m-2 3L16 9',
};
const icon = name => '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="'+(paths[name] || paths.book)+'"/></svg>';
const key = 'org.phonetutor.study.v1';
const today = () => Planner.dateKey(new Date());
const asDate = day => new Date(day + 'T12:00:00');
const niceDate = (day, options = {month:'short',day:'numeric'}) => asDate(day).toLocaleDateString(undefined,options);
const minuteLabel = min => new Date(2000,0,1,0,min).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
const duration = min => min < 60 ? min+' min' : Math.floor(min/60)+'h'+(min%60 ? ' '+min%60+'m' : '');
const nativeApp = Boolean(window.PhoneTutorAndroid || window.webkit?.messageHandlers?.phoneTutor);
const callbacks = new Map();
window.PhoneTutorReceive = msg => {
  if (typeof msg === 'string') { try { msg=JSON.parse(msg); } catch {return;} }
  const call=callbacks.get(msg?.id); if(!call) return;
  clearTimeout(call.timer); callbacks.delete(msg.id);
  if(msg.ok) call.resolve(msg.value); else call.reject(new Error(msg.error || 'This action could not be completed.'));
};
function nativeCall(action,payload={}) {
  if(!nativeApp) return Promise.reject(new Error('Open PhoneTutor on Android or iPhone to use this feature.'));
  return new Promise((resolve,reject)=>{
    const id=uid(), message={id,action,payload};
    const timer=setTimeout(()=>{callbacks.delete(id);reject(new Error('The request timed out. Please try again.'));},180000);
    callbacks.set(id,{resolve,reject,timer});
    try {
      if(window.PhoneTutorAndroid) window.PhoneTutorAndroid.postMessage(JSON.stringify(message));
      else window.webkit.messageHandlers.phoneTutor.postMessage(message);
    } catch(error){clearTimeout(timer);callbacks.delete(id);reject(error);}
  });
}
let storageFailure='';
const diskAndroid = typeof window.PhoneTutorAndroid?.readPlannerState === 'function';
const diskIOS = Boolean(window.webkit?.messageHandlers?.phoneTutor);
function readState(){
  try {
    const native = diskAndroid ? window.PhoneTutorAndroid.readPlannerState() :
      diskIOS ? window.prompt('__phonetutor_read_state__','') : null;
    const raw=native ?? localStorage.getItem(key);
    if(raw)return Planner.normalizeState(JSON.parse(raw));
  } catch{storageFailure='Your saved data could not be read. Reopen the app before editing.';}
  return Planner.createInitialState(new Date());
}
let state=readState(), schedule, scheduleStamp=0, nextRefresh=0, refreshTimer;
const ui={tab:'today',day:today(),planView:'week',libraryView:'subjects',query:'',hasKey:false,connected:false,chat:[],chatBusy:false,chatEpoch:0,subjectFilter:'',sheet:null};
const taskBy = id=>state.tasks.find(t=>t.id===id);
const subjectBy = id=>state.subjects.find(s=>s.id===id);
const resourceBy = id=>state.resources.find(r=>r.id===id);
function rebuild(force=false){
  const now=new Date(), last=Number(state.scheduleAnchor);
  const valid=Number.isFinite(last) && last<=+now && Planner.dateKey(new Date(last))===today();
  if(force || !valid){state.scheduleAnchor=+now;schedule=Planner.plan(state,now);}
  else{
    schedule=Planner.plan(state,new Date(last));
    const elapsed=schedule.blocks.some(b=>b.date===today() && new Date(b.date+'T00:00:00').setHours(0,b.start+b.minutes,0,0)<=+now);
    if(elapsed){state.scheduleAnchor=+now;schedule=Planner.plan(state,now);}
  }
  scheduleStamp=Date.now();
  const day=today(), midnight=new Date();midnight.setHours(24,0,0,0);
  nextRefresh=+midnight;
  const first=schedule.blocks[0];
  if(first?.date===day)nextRefresh=Math.min(nextRefresh,new Date(day+'T00:00:00').setHours(0,first.start+first.minutes,0,0));
  for(const task of state.tasks){
    if(task.done || task.due!==day || !task.dueTime)continue;
    const deadline=+new Date(day+'T'+task.dueTime+':00');
    if(deadline>scheduleStamp)nextRefresh=Math.min(nextRefresh,deadline);
  }
  clearTimeout(refreshTimer);
  refreshTimer=setTimeout(()=>{if(!document.hidden)refreshSchedule();},Math.max(1000,nextRefresh-Date.now()+150));
}
function persist(){
  if(storageFailure)throw new Error(storageFailure);
  try{
    const json=JSON.stringify(state);
    if(diskAndroid || diskIOS){
      const saved=diskAndroid ? window.PhoneTutorAndroid.writePlannerState(json) : window.prompt('__phonetutor_write_state__',json)==='ok';
      if(!saved)throw new Error();
      try{localStorage.removeItem(key);}catch{}
    }else localStorage.setItem(key,json);
  }catch{throw new Error('Phone storage is unavailable or full. Your edit could not be saved.');}
}
function commit(change,{planChanged=true}={}){
  const snapshot=JSON.stringify(state);
  try{change(state); if(planChanged)rebuild(true); persist();}
  catch(error){state=JSON.parse(snapshot); rebuild();throw error;}
  render(); if(planChanged && state.settings.reminders)queueReminders();
}
function toast(message){
  const el=$('#toast');el.textContent=message;el.classList.add('show');clearTimeout(toast.timer);
  toast.timer=setTimeout(()=>el.classList.remove('show'),3500);
}
function openSheet(name,title,html){
  const el=$('#sheet'); ui.sheet=name;
  $('#sheet-body').innerHTML='<div class="dialog-head"><h2 id="sheet-title">'+escapeHtml(title)+'</h2><button class="icon-btn" data-act="close" aria-label="Close">'+icon('close')+'</button></div>'+html;
  if(!el.open){if(el.showModal)el.showModal();else el.setAttribute('open','');}
  el.scrollTop=0;
}
function closeSheet(){ui.sheet=null; const d=$('#sheet');if(d.open && d.close)d.close();else d.removeAttribute('open');}
function go(tab){closeSheet();ui.tab=tab;if(Date.now()>=nextRefresh)refreshSchedule(true);render();window.scrollTo(0,0);$('#content').focus({preventScroll:true});}
function report(error){
  const el=$('#sheet[open] .error') || $('#content .error');
  if(el)el.textContent=error.message || String(error);else toast(error.message || String(error));
}
const button=(act,label,style='secondary',sym='',id='')=>'<button type="button" class="'+style+'" data-act="'+act+'" '+idAttr(id)+'>'+(sym?icon(sym):'')+escapeHtml(label)+'</button>';
const formEnd=(label,extra='')=>'<p class="error" role="alert"></p><div class="buttons">'+extra+'<button class="btn" type="submit">'+escapeHtml(label)+'</button></div>';
const input=(label,name,type='text',value='',attr='')=>'<label class="field">'+escapeHtml(label)+'<input name="'+name+'" type="'+type+'" value="'+escapeHtml(value)+'" '+attr+'></label>';
const option=(v,label,active)=>'<option value="'+escapeHtml(v)+'"'+(v===active?' selected':'')+'>'+escapeHtml(label)+'</option>';
const select=(label,name,options)=>'<label class="field">'+escapeHtml(label)+'<select name="'+name+'" aria-label="'+escapeHtml(label)+'">'+options+'</select></label>';
const textArea=(label,name,value,attr='')=>'<label class="field">'+escapeHtml(label)+'<textarea rows="4" name="'+name+'" '+attr+'>'+escapeHtml(value)+'</textarea></label>';
const subjectsOptions=(v,first='General study')=>option('',first,v)+state.subjects.map(s=>option(s.id,s.name,v)).join('');
const logEntries=()=>Array.isArray(state.history)?state.history:[];
function logStudy(task,minutes){
  state.history=[...logEntries(),{id:uid(),taskId:task.id,date:today(),minutes,title:task.title,subjectId:task.subjectId}];
}
function sortedTasks(tasks){return [...tasks].sort((a,b)=>Number(a.done)-Number(b.done)||String(a.due).localeCompare(String(b.due))||(a.order??0)-(b.order??0));}
