'use strict';
async function dropUnusedFile(fileUri){
  if(fileUri && nativeApp && !state.resources.some(r=>r.uri===fileUri))
    await nativeCall('deleteFile',{uri:fileUri}).catch(()=>toast('The saved file can be removed with Erase local data in Settings.'));
}
async function handleTutor(form){
  const d=formValues(form), question=requiredText(d.question,'a question'), epoch=ui.chatEpoch;
  if(ui.chatBusy)return;ui.chatBusy=true;ui.question=question;ui.subjectFilter=d.subjectId;
  try{
    const content=await askTutor({question,subjectId:d.subjectId,history:ui.chat});
    if(epoch!==ui.chatEpoch)return;
    ui.chat.push({role:'user',content:question,subjectId:d.subjectId},{role:'assistant',content,subjectId:d.subjectId});
    ui.question='';ui.chatBusy=false;render();
    if(ui.tab==='tutor')$('#content .section .answer')?.scrollIntoView({block:'center'});
  }finally{ui.chatBusy=false;}
}
const actions={
  'report-content':async(id,el)=>{
    const box=el.closest('details'), reason=box.querySelector('textarea').value.trim(), status=box.querySelector('[role=status]');
    if(!reason){status.textContent='Enter a reason first.';return;}
    const [kind,index]=id.split('-');
    const text=kind==='reply'?ui.chat[Number(index)]?.content:syllabusDraft?.topics.map(t=>t.title).join('\n');
    if(!text)return;
    try{await nativeCall('reportContent',{kind,text:text.slice(0,16000),reason});status.textContent='Report sent.';el.hidden=true;}
    catch(error){status.textContent=error.message;}
  },
  nav:id=>go(id),close:()=>closeSheet(),settings:()=>showSettings(),routine:()=>showRoutine(),'ai-settings':()=>showAISettings(),
  'plan-view':id=>{ui.planView=id;render();},'library-view':id=>{ui.libraryView=id;render();},
  'planner-today':()=>{ui.day=today();ui.planView='week';go('planner');},day:id=>{ui.day=id;render();},
  'step-week':id=>{ui.day=Planner.addDays(ui.day,Number(id)*7);render();},'show-backlog':()=>{ui.planView='backlog';go('planner');},
  task:id=>showTask(id),detail:showDetail,'toggle-task':toggleTask,'log-block':(id,el)=>finishTask(id,Number(el.dataset.min)),
  'delete-task':id=>confirmDelete('Delete task?','This removes the task from your plan. Its child tasks and recorded study time stay in your planner.','confirmed-delete-task',id),
  'confirmed-delete-task':deleteTask,
  subject:showSubject,'subject-detail':subjectDetail,'subject-task':id=>showTask('',{subjectId:id}),
  'delete-subject':id=>confirmDelete('Delete subject?','Its tasks, materials and previous study time will move to General study.','confirmed-delete-subject',id),
  'confirmed-delete-subject':id=>{commit(s=>{s.subjects=s.subjects.filter(x=>x.id!==id);for(const x of [...s.tasks,...s.resources,...s.notices,...logEntries()])if(x.subjectId===id)x.subjectId='';});closeSheet();toast('Subject deleted');},
  resource:showResource,'resource-detail':resourceDetail,'pick-resource':pickResource,
  'open-resource':id=>resourceDetail(id),'open-file':id=>nativeCall('openFile',{uri:resourceBy(id)?.uri}),'open-url':id=>openUrl(resourceBy(id)?.url),
  'delete-resource':id=>confirmDelete('Delete resource?','This removes the saved resource and its links from tasks. Your original file stays in place.','confirmed-delete-resource',id),
  'confirmed-delete-resource':async id=>{const uri=resourceBy(id)?.uri;commit(s=>{s.resources=s.resources.filter(r=>r.id!==id);s.tasks.forEach(t=>{if(t.resourceId===id)t.resourceId='';if(t.resourceIds)t.resourceIds=t.resourceIds.filter(x=>x!==id);});},{planChanged:false});closeSheet();await dropUnusedFile(uri);toast('Resource deleted');},
  syllabus:showSyllabus,'pick-syllabus':pickSyllabus,
  classroom:showClassroom,'sync-classroom':async()=>{const message=await syncClassroom();render();if(ui.sheet==='classroom')showClassroom();toast(message);},
  'disconnect-classroom':async()=>{cancelClassroomSync();await nativeCall('classroomDisconnect');ui.connected=false;render();showClassroom();toast('Classroom disconnected');},
  notice:showNotice,'notice-link':id=>openUrl(state.notices.find(n=>n.id===id)?.url),
  'schedule-notice':id=>{const n=state.notices.find(n=>n.id===id);if(n)showTask('',{title:n.title,subjectId:n.subjectId,noticeId:n.id,due:n.due||state.settings.semesterEnd,dueTime:n.dueTime});},
  practice:()=>recallPractice(),'save-recall':id=>{const t=taskBy(id),notes=$('[name="recall"]').value.trim();if(t)commit(()=>{t.practiceNotes=notes;},{planChanged:false});closeSheet();toast('Practice notes saved');},
  'clear-chat':()=>{ui.chatEpoch++;ui.chat=[];ui.question='';render();},
};
const submissions={
  'task-form':saveTask,'subject-form':saveSubject,'syllabus-form':reviewSyllabus,'confirm-syllabus':createSyllabus,'tutor-form':handleTutor,
  'resource-form':async form=>{const previous=resourceBy(form.dataset.id)?.uri;saveResource(form);await dropUnusedFile(previous);},
};
async function runAction(fn,el){
  if(!fn||el.disabled)return;
  const old=el.textContent;
  const busyLabel={'sync-classroom':'Syncing…','syllabus-form':'Reading topics…','tutor-form':'Asking your tutor…'}[el.dataset.act||el.form?.id];
  el.disabled=true;if(busyLabel)el.textContent=busyLabel;
  try{await fn();}catch(error){report(error);}
  finally{if(el.isConnected){el.disabled=false;if(busyLabel)el.textContent=old;}}
}
document.addEventListener('click',event=>{
  const el=event.target.closest('[data-act]');if(!el)return;
  const handler=actions[el.dataset.act] || settingsActions[el.dataset.act];if(handler)runAction(()=>handler(el.dataset.id||'',el),el);
});
document.addEventListener('submit',event=>{
  event.preventDefault();const form=event.target, handler=submissions[form.id]||settingsForms[form.id];
  if(handler){const el=form.querySelector('button[type="submit"]')||form.querySelector('button.btn');runAction(()=>handler(form),el);}
});
document.addEventListener('input',event=>{if(event.target.form?.id==='tutor-form'&&event.target.name==='question')ui.question=event.target.value;});
document.addEventListener('change',event=>{
  if(event.target.name==='practice-topic')recallPractice(event.target.value);
  if(event.target.form?.id==='tutor-form'&&event.target.name==='subjectId')ui.subjectFilter=event.target.value;
});
$('#sheet').addEventListener('cancel',()=>{ui.sheet=null;});
$('#sheet').addEventListener('close',()=>{
  if($('#sheet').open)return;
  ui.sheet=null;
  if(syllabusDraft?.file?.uri)dropUnusedFile(syllabusDraft.file.uri);
  if(resourceFile?.uri)dropUnusedFile(resourceFile.uri);
  syllabusDraft=null;resourceFile=null;
});
window.PhoneTutorBack=()=>{if($('#sheet').open){closeSheet();return true;}if(ui.tab!=='today'){go('today');return true;}return false;};
function refreshSchedule(force=false){
  if(document.hidden || Date.now()<nextRefresh)return;
  // Recalculate reminders on time, even while a form is open. Preserve its inputs.
  rebuild(true);
  try{persist();}catch(error){report(error);}
  if(state.settings.reminders)queueReminders();
  if(!$('#sheet').open && ui.tab!=='tutor' && force!==true)render();
}
$('#settings-button').innerHTML=icon('settings');$('.mark').innerHTML=icon('book');
rebuild();render();
try{persist();}catch(error){report(error);}
if(nativeApp){
  Promise.allSettled(['aiKey','classroomToken'].map(k=>nativeCall('getSecret',{key:k}))).then(([ai,cl])=>{
    ui.hasKey=Boolean(ai.value);ui.connected=Boolean(cl.value);if(!$('#sheet').open && ui.tab!=='tutor')render();else if(ui.tab==='tutor'&&!ui.question)render();
  });
  if(state.settings.reminders)queueReminders();
}
document.addEventListener('visibilitychange',refreshSchedule);
