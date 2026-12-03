'use strict';
const levelNames={day:'Daily task',week:'Weekly target',semester:'Semester target'};
const formValues=form=>Object.fromEntries(new FormData(form));
function requiredText(value,label){const s=String(value||'').trim();if(!s)throw new Error('Enter '+label+'.');return s;}
function safeUrl(value){
  let u;try{u=new URL(value);}catch{throw new Error('Enter a full https:// or http:// link.');}
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw new Error('Use a web link without embedded credentials.');
  return u.href;
}
function showTask(id='',seed={}){
  const t=taskBy(id)||{};
  const values={title:'',subjectId:'',level:'day',minutes:state.settings.sessionMinutes,due:state.settings.semesterEnd,preferredDate:ui.tab==='planner'&&ui.planView==='week'?ui.day:'',order:state.tasks.length+1,...t,...seed};
  const parents=state.tasks.filter(p=>p.id!==id && p.level!=='day');
  openSheet('task',id?'Edit task':'Add task','<form id="task-form" '+idAttr(id)+' data-notice="'+escapeHtml(seed.noticeId||'')+'">'+
    input('Task title','title','text',values.title,'required maxlength="200" placeholder="e.g. Review chapter 2"')+
    '<div class="field-row">'+select('Subject','subjectId',subjectsOptions(values.subjectId))+select('Task level','level',Object.entries(levelNames).map(([k,n])=>option(k,n,values.level)).join(''))+'</div>'+
    '<div class="field-row">'+input('Due date','due','date',values.due,'required')+input('Due time (optional)','dueTime','time',values.dueTime)+'</div>'+
    '<div class="field-row">'+input('Estimated minutes','minutes','number',values.minutes,'required min="1" max="10080"')+input('Order within deadline','order','number',values.order,'required min="0" max="999999"')+'</div>'+
    '<details'+(values.preferredDate||values.parentId||values.resourceId?' open':'')+'><summary>Timing, target and resource</summary><div class="stack"><div class="field-row">'+input('Preferred date','preferredDate','date',values.preferredDate)+input('Preferred start','preferredTime','time',values.preferredTime)+'</div>'+
    select('Part of target','parentId',option('','Independent task',values.parentId)+parents.map(p=>option(p.id,p.title,values.parentId)).join(''))+
    select('Linked resource','resourceId',option('','None',values.resourceId)+state.resources.map(r=>option(r.id,r.title,values.resourceId)).join(''))+'</div></details>'+formEnd(id?'Save changes':'Add task')+'</form>');
}
function saveTask(form){
  const d=formValues(form), old=taskBy(form.dataset.id), id=old?.id||uid();
  d.title=requiredText(d.title,'a task title');d.minutes=Number(d.minutes);d.order=Number(d.order);
  if(d.preferredTime&&!d.preferredDate)throw new Error('Choose a preferred date for this start time.');
  if(d.preferredDate && d.preferredDate>d.due)throw new Error('Place the preferred date on or before the deadline.');
  const rank={day:0,week:1,semester:2}, parent=taskBy(d.parentId);
  if(parent && (rank[parent.level]<=rank[d.level] || parent.subjectId!==d.subjectId))throw new Error('Choose a higher-level target in the same subject.');
  if(state.tasks.some(t=>t.parentId===id&&(rank[t.level]>=rank[d.level]||t.subjectId!==d.subjectId)))throw new Error('Move the linked tasks before changing this target’s level or subject.');
  if(old && d.minutes<(old.completedMinutes||0))throw new Error('The estimate must cover the time already studied.');
  commit(s=>{
    const rec={done:false,completedMinutes:0,...old,...d,id};
    if(old?.resourceId!==d.resourceId)rec.resourceIds=d.resourceId?[d.resourceId]:[];
    if(old)s.tasks.splice(s.tasks.indexOf(old),1,rec);else s.tasks.push(rec);
    const n=s.notices.find(x=>x.id===form.dataset.notice);if(n)n.taskId=id;
  });
  closeSheet();toast(old?'Task updated':'Task added');
}
function showDetail(id){
  const t=taskBy(id);if(!t)return;
  const p=schedule.progress[id], children=state.tasks.filter(c=>c.parentId===id);
  const next=schedule.blocks.filter(b=>b.taskId===id), resources=[...new Set([t.resourceId,...(t.resourceIds||[])])].map(resourceBy).filter(Boolean), warnings=schedule.warnings.filter(w=>w.taskId===id);
  const done=p?.done===p?.total;
  const parts=[subjectBy(t.subjectId)?.name||'General study',levelNames[t.level]];
  const parent=taskBy(t.parentId);if(parent)parts.push(parent.title);
  openSheet('detail',t.title,'<div class="stack"><p class="small">'+escapeHtml(parts.join(' · '))+'</p><div class="panel"><p class="eyebrow">Deadline</p><h3>'+escapeHtml(niceDate(t.due,{weekday:'short',month:'short',day:'numeric',year:'numeric'})+(t.dueTime?' · '+t.dueTime:''))+'</h3><p class="small">'+escapeHtml(children.length?p.done+' of '+p.total+' tasks complete':duration(p.completedMinutes)+' of '+duration(p.minutes)+' completed')+'</p></div>'+
    warnings.map(w=>'<div class="notice">'+escapeHtml(w.message)+'</div>').join('')+
    resources.map(res=>actionRow('open-resource',res.title,res.url?'Reference link':'Study resource',res.url?'link':'file','sand',res.id)).join('')+
    (next.length?'<div><p class="eyebrow">Scheduled sessions</p>'+next.slice(0,8).map(b=>'<p class="small">'+escapeHtml(niceDate(b.date)+' · '+minuteLabel(b.start)+' · '+duration(b.minutes))+'</p>').join('')+(next.length>8?'<p class="small">+'+(next.length-8)+' more in Planner</p>':'')+'</div>':'')+
    (children.length?taskRows(children):'')+'<div class="buttons">'+button('task','Edit','secondary','pencil',id)+(!children.length?button('toggle-task',done?'Undo completion':'Mark complete','btn',done?'back':'check',id):'')+'</div>'+button('delete-task','Delete task','text-btn','',id)+'</div>');
}
function finishTask(id,requested){
  const t=taskBy(id);if(!t)return;
  const remaining=Math.max(0,t.minutes-(t.completedMinutes||0));
  const amount=Math.min(remaining,requested||remaining);
  if(!amount || t.done)return;
  commit(()=>{t.completedMinutes=(t.completedMinutes||0)+amount;t.done=t.completedMinutes>=t.minutes;logStudy(t,amount);});closeSheet();toast(duration(amount)+' recorded');
}
function toggleTask(id){
  const t=taskBy(id);if(!t)return;
  if(t.done || t.completedMinutes>=t.minutes){
    commit(s=>{const last=[...logEntries()].reverse().find(l=>l.taskId===id);if(last)s.history=logEntries().filter(l=>l.id!==last.id);t.done=false;t.completedMinutes=last?Math.max(0,t.minutes-last.minutes):0;});closeSheet();toast('Task reopened');
  }else finishTask(id);
}
function confirmDelete(title,info,act,id){
  openSheet('delete',title,'<div class="stack"><p class="body-copy">'+escapeHtml(info)+'</p><p class="error" role="alert"></p><div class="buttons">'+button('close','Cancel')+button(act,'Delete','danger','',id)+'</div></div>');
}
function deleteTask(id){
  commit(s=>{s.tasks=s.tasks.filter(t=>t.id!==id);for(const t of s.tasks)if(t.parentId===id)t.parentId='';});
  closeSheet();toast('Task deleted');
}
function showSubject(id=''){
  const s=subjectBy(id)||{};
  openSheet('subject',id?'Edit subject':'New subject','<form id="subject-form" '+idAttr(id)+'>'+input('Subject name','name','text',s.name,'required maxlength="100" placeholder="e.g. Data structures"')+textArea('Syllabus or chapter notes','syllabus',s.syllabus,'maxlength="20000"')+formEnd('Save subject')+'</form>');
}
function saveSubject(form){
  const d=formValues(form), s=subjectBy(form.dataset.id);d.name=requiredText(d.name,'a subject name');
  if(state.subjects.some(x=>x.id!==s?.id && x.name.toLowerCase()===d.name.toLowerCase()))throw new Error('A subject with this name already exists.');
  commit(st=>{if(s)Object.assign(s,d);else st.subjects.push({...d,id:uid()});},{planChanged:false});closeSheet();toast('Subject saved');
}
function subjectDetail(id){
  const s=subjectBy(id);if(!s)return;
  const resources=state.resources.filter(r=>r.subjectId===id);
  openSheet('subject-detail',s.name,'<div class="stack">'+(s.syllabus?'<details><summary>Syllabus notes</summary><p class="answer">'+escapeHtml(s.syllabus)+'</p></details>':'')+
    actionRow('syllabus','Plan from syllabus','Review topics before adding them','spark','lilac',id)+
    '<div class="buttons">'+button('subject','Edit subject','secondary','pencil',id)+button('subject-task','Add task','secondary','plus',id)+'</div>'+
    (resources.length?'<h3>Resources</h3>'+resources.map(r=>actionRow('resource-detail',r.title,r.chapter||'Open material','file','sand',r.id)).join(''):'')+
    '<h3>Tasks and targets</h3>'+taskRows(state.tasks.filter(t=>t.subjectId===id))+button('delete-subject','Delete subject','text-btn','',id)+'</div>');
}
let resourceFile=null;
function showResource(id=''){
  const r=resourceBy(id)||{};resourceFile=null;
  openSheet('resource',id?'Edit resource':'Add resource','<form id="resource-form" '+idAttr(id)+'>'+input('Title','title','text',r.title,'required maxlength="180" placeholder="Book, lecture, or chapter"')+
    select('Subject','subjectId',subjectsOptions(r.subjectId))+input('Chapter or topic (optional)','chapter','text',r.chapter,'maxlength="180"')+
    input('Website or video link','url','url',r.url,'placeholder="https://…" maxlength="4000"')+textArea('Notes','notes',r.notes,'maxlength="12000"')+
    '<div>'+button('pick-resource',r.uri?'Replace file':'Attach a file','secondary','upload')+' <span class="small" id="file-name">'+escapeHtml(r.filename||'')+'</span></div>'+formEnd('Save resource')+'</form>');
}
async function pickResource(){
  const form=$('#resource-form');const file=await nativeCall('pickFile',{kind:'resource'});if(!file || !form.isConnected)return;
  resourceFile=file;$('#file-name').textContent=file.name;if(!form.elements.title.value)form.elements.title.value=file.name;
}
function saveResource(form){
  const d=formValues(form), old=resourceBy(form.dataset.id);d.title=requiredText(d.title,'a resource title');d.url=d.url.trim()?safeUrl(d.url):'';
  if(!d.url&&!d.notes.trim()&&!resourceFile&&!old?.uri)throw new Error('Add a link, attach a file, or write a note.');
  const record={...old,...d,id:old?.id||uid()};if(resourceFile)Object.assign(record,{uri:resourceFile.uri,filename:resourceFile.name,mime:resourceFile.mime});
  commit(s=>{if(old)s.resources.splice(s.resources.indexOf(old),1,record);else s.resources.push(record);},{planChanged:false});resourceFile=null;closeSheet();toast('Resource saved');
}
function resourceDetail(id){
  const r=resourceBy(id);if(!r)return;
  openSheet('resource-detail',r.title,'<div class="stack"><p class="small">'+escapeHtml([subjectBy(r.subjectId)?.name||'General study',r.chapter].filter(Boolean).join(' · '))+'</p>'+
    (r.url?actionRow('open-url','Open link',r.url,'link','sand',r.id):'')+(r.uri?actionRow('open-file','Open file',r.filename||r.title,'file','lilac',r.id):'')+
    (r.notes?'<p class="answer">'+escapeHtml(r.notes)+'</p>':'')+'<div class="buttons">'+button('resource','Edit resource','secondary','pencil',id)+button('delete-resource','Delete','danger','',id)+'</div></div>');
}
async function openUrl(url){
  const clean=safeUrl(url);if(nativeApp)await nativeCall('openLink',{url:clean});else window.open(clean,'_blank','noopener,noreferrer');
}
let syllabusDraft=null;
function showSyllabus(id=''){
  const subject=subjectBy(id);
  syllabusDraft={existingId:subject?.id||'',file:null,topics:null};
  openSheet('syllabus','Plan from a syllabus','<form id="syllabus-form">'+input('Subject name','name','text',subject?.name||'','required maxlength="100" placeholder="e.g. Database systems"')+
    textArea('Topics or syllabus text','text',subject?.syllabus||'','maxlength="20000" placeholder="Relational models&#10;Keys and constraints&#10;Query optimization"')+
    input('Finish by','due','date',state.settings.semesterEnd,'required')+
    select('Planning method','method',option('local','Offline · one topic per line','local')+option('ai','AI · estimate topics and effort','local'))+
    '<div>'+button('pick-syllabus','Attach PDF or photo','secondary','upload')+' <span id="syllabus-filename" class="small"></span></div><p class="hint">Offline planning uses your topic list. AI planning sends this subject’s text, referenced material titles and links, and any attached file to Anthropic using your key.</p>'+formEnd('Review topics')+'</form>');
}
async function pickSyllabus(){
  const form=$('#syllabus-form'),draft=syllabusDraft;
  const f=await nativeCall('pickFile',{kind:'syllabus'});if(!f||!form.isConnected||draft!==syllabusDraft)return;
  if(f.mime==='text/plain'&&f.base64){
    const bytes=Uint8Array.from(atob(f.base64),c=>c.charCodeAt(0));
    const text=new TextDecoder().decode(bytes);if(text.length>20000)throw new Error('Keep syllabus text under 20,000 characters.');
    form.elements.text.value=text;
    draft.file={...f,base64:undefined};
  }else{draft.file=f;form.elements.method.value='ai';}
  $('#syllabus-filename').textContent=f.name;
}
async function reviewSyllabus(form){
  const d=formValues(form), draft=syllabusDraft;d.name=requiredText(d.name,'a subject name');const text=d.text.trim();
  const start=state.settings.semesterStart>today()?state.settings.semesterStart:today();
  if(d.due<start || d.due>state.settings.semesterEnd)throw new Error('Choose a deadline between the semester start (or today) and the semester end.');
  const sub=subjectBy(draft.existingId)||state.subjects.find(s=>s.name.toLowerCase()===d.name.toLowerCase());
  let topics;
  if(d.method==='ai'){
    if(!ui.hasKey)throw new Error('Connect your Anthropic API key in Settings, or choose offline planning.');
    if(!text&&!draft.file?.base64)throw new Error('Add syllabus text or attach a PDF or photo.');
    topics=await aiTopics({text,subject:d.name,file:draft.file?.base64?draft.file:null,refs:sub?state.resources.filter(r=>r.subjectId===sub.id):[]});
  }else{
    if(draft.file?.base64 && draft.file.mime!=='text/plain')throw new Error('Choose AI to read this file, or enter the topics in a new offline plan.');
    topics=Planner.parseSyllabus(text).map(title=>({title,minutes:state.settings.sessionMinutes}));
  }
  if(draft!==syllabusDraft||!form.isConnected)return;
  if(!topics.length)throw new Error('Enter at least one topic, one per line.');
  if(topics.length>150)throw new Error('Use up to 150 topics per plan. Split longer syllabi into units.');
  draft.existingId=sub?.id||'';Object.assign(draft,{topics,name:d.name,due:d.due,text});
  openSheet('review-syllabus','Review your topics','<form id="confirm-syllabus"><p class="small">'+escapeHtml(d.name)+' · '+topics.length+' topics · Finish by '+escapeHtml(niceDate(d.due))+'</p><p class="hint">Adjust each topic and its study minutes. PhoneTutor will create a semester target, weekly targets and daily tasks.</p>'+
    topics.map((t,i)=>'<div class="topic-edit">'+input('Topic '+(i+1),'title'+i,'text',t.title,'maxlength="240" required')+input('Minutes','min'+i,'number',Math.max(1,Math.round(t.minutes)||30),'min="1" max="10080" required')+'</div>').join('')+(d.method==='ai'?contentReport('outline',0):'')+formEnd('Create study plan')+'</form>');
}
function createSyllabus(form){
  const dr=syllabusDraft, d=formValues(form), subjectId=dr.existingId||uid(), semId=uid();
  const topics=dr.topics.map((_,i)=>({title:requiredText(d['title'+i],'a topic title'),minutes:Number(d['min'+i])}));
  const resourceId=dr.file?.uri?uid():'';
  const outline=buildOutline(state,topics,dr.due,new Date(),{subjectId,sourceResourceId:resourceId});
  commit(s=>{
    let subject=subjectBy(subjectId);
    if(subject)Object.assign(subject,{name:dr.name,syllabus:dr.text});else s.subjects.push({id:subjectId,name:dr.name,syllabus:dr.text});
    if(resourceId)s.resources.push({id:resourceId,subjectId,title:dr.file.name,filename:dr.file.name,mime:dr.file.mime,uri:dr.file.uri});
    const make=(props)=>({subjectId,done:false,completedMinutes:0,resourceId,order:s.tasks.length,...props});
    s.tasks.push(make({id:semId,title:'Complete '+dr.name,level:'semester',due:dr.due,minutes:outline.minutes}));
    for(const group of outline.groups){
      const parentId=uid();
      s.tasks.push(make({id:parentId,parentId:semId,title:dr.name+' · Week '+group.weekNumber,level:'week',due:group.due,minutes:group.minutes}));
      for(const topic of group.topics)s.tasks.push(make({id:uid(),parentId,...topic,level:'day'}));
    }
  });
  syllabusDraft=null;ui.planView='week';ui.day=outline.start;go('planner');toast('Study plan created');
}
function showClassroom(){
  const notices=[...state.notices].sort((a,b)=>String(b.updatedAt||b.due).localeCompare(String(a.updatedAt||a.due)));
  openSheet('classroom','Google Classroom','<div class="stack"><p class="small">Sync your active courses, assignments and announcements. Dated coursework becomes a task. You can schedule other notices yourself.</p>'+
    '<div class="buttons">'+button('sync-classroom',ui.connected?'Sync now':'Connect and sync','btn','classroom')+(ui.connected?button('disconnect-classroom','Disconnect'):'')+'</div><p class="error" role="alert"></p>'+
    (notices.length?'<div class="rows">'+notices.map(n=>'<button class="row" data-act="notice" '+idAttr(n.id)+'><span class="row-main"><strong>'+escapeHtml(n.title)+'</strong><small>'+escapeHtml([subjectBy(n.subjectId)?.name,n.due?'Due '+niceDate(n.due):'Notice',taskBy(n.taskId)?'In planner':''].filter(Boolean).join(' · '))+'</small></span>'+icon('next')+'</button>').join('')+'</div>':emptyCard('classroom','No imported notices','Synced notices will appear here.'))+'</div>');
}
function showNotice(id){
  const n=state.notices.find(x=>x.id===id);if(!n)return;
  openSheet('notice',n.title,'<div class="stack"><p class="small">'+escapeHtml(subjectBy(n.subjectId)?.name||'Classroom')+'</p><p class="answer">'+escapeHtml(n.text||'')+'</p>'+
    (n.url?button('notice-link','Open in Classroom','secondary','link',id):'')+
    (taskBy(n.taskId)?button('detail','View task','btn','arrow',n.taskId):button('schedule-notice','Schedule task','btn','plus',n.id))+'</div>');
}
function recallPractice(id=''){
  const topics=state.tasks.filter(t=>t.level==='day'), chosen=taskBy(id)||topics.find(t=>!t.done)||topics[0];
  if(!chosen){openSheet('practice','Recall practice',emptyCard('pencil','Choose a study topic first','Add a task from your syllabus to practice it here.',button('task','Add task','text-btn','plus')));return;}
  openSheet('practice','Recall practice','<div class="stack">'+select('Study topic','practice-topic',topics.map(t=>option(t.id,t.title,chosen.id)).join(''))+
    '<div class="tutor-card"><p class="eyebrow">Active recall</p><h2>'+escapeHtml(chosen.title)+'</h2><p class="small">Explain this topic in your own words, give a concrete example, then check your source.</p></div>'+
    textArea('Your practice notes','recall',chosen.practiceNotes||'','maxlength="4000" placeholder="What can you recall without looking?"')+
    (resourceBy(chosen.resourceId)?button('open-resource','Check linked resource','secondary','book',chosen.resourceId):'')+button('save-recall','Save practice notes','btn','check',chosen.id)+'</div>');
}

function contentReport(kind,index){
  return '<details class="content-report"><summary>Report generated content</summary><label class="field">Reason<textarea maxlength="1200" rows="2"></textarea></label><p class="small">Send this generated content and your reason to the publisher.</p>'+button('report-content','Send report','secondary','',kind+'-'+index)+'<p class="small" role="status"></p></details>';
}
