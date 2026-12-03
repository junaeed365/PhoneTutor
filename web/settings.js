'use strict';
const weekdayNames=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
function showSettings(){
  openSheet('settings','Settings','<div class="stack">'+
    button('routine','Semester and study hours')+button('ai-settings','AI account')+
    button('classroom','Google Classroom')+button('reminder-switch',state.settings.reminders?'Disable reminders':'Enable reminders')+
    button('privacy-info','Privacy and storage')+button('confirm-erase','Erase local data','danger')+'<p class="error" role="alert"></p></div>');
}
function weekdayChecks(selected){
  return '<div class="checks">'+weekdayNames.map((day,i)=>'<label><input type="checkbox" name="weekday" value="'+i+'" '+(selected.includes(i)?'checked':'')+'>'+day+'</label>').join('')+'</div>';
}
function busyRow(block){
  return '<fieldset><legend>Busy period</legend>'+input('Name','busyTitle','text',block.title)+weekdayChecks(block.days)+
    input('Starts','busyStart','time',block.start,'required')+input('Ends','busyEnd','time',block.end,'required')+
    button('remove-period','Remove period')+'</fieldset>';
}
function showRoutine(){
  const s=state.settings;
  let fields=input('Semester begins','semesterStart','date',s.semesterStart,'required')+input('Semester ends','semesterEnd','date',s.semesterEnd,'required');
  for(const [k,label] of [['studyStart','Study window starts'],['studyEnd','Study window ends'],['sleepStart','Bedtime'],['sleepEnd','Wake time']])fields+=input(label,k,'time',s[k],'required');
  openSheet('routine','Study hours','<form id="hours-form">'+fields+
    input('Minutes per session','sessionMinutes','number',s.sessionMinutes,'min="1" max="1440" required')+
    '<fieldset id="study-days"><legend>Study days</legend>'+weekdayChecks(s.studyDays)+'</fieldset><section id="periods">'+
    s.routine.map(busyRow).join('')+'</section>'+button('add-period','Add busy period')+formEnd('Save hours')+'</form>');
}
function checkedDays(el){return Array.from(el.querySelectorAll('input[name="weekday"]:checked'),x=>Number(x.value));}
function saveHours(form){
  const values={};
  for(const key of ['semesterStart','semesterEnd','studyStart','studyEnd','sleepStart','sleepEnd'])values[key]=form.elements[key].value;
  if(values.semesterStart>values.semesterEnd)throw new Error('End the semester on or after its start.');
  values.sessionMinutes=Number(form.elements.sessionMinutes.value);
  values.studyDays=checkedDays(form.querySelector('#study-days'));
  values.routine=Array.from(form.querySelectorAll('#periods fieldset'),row=>({
    title:row.querySelector('[name=busyTitle]').value.trim(),days:checkedDays(row),
    start:row.querySelector('[name=busyStart]').value,end:row.querySelector('[name=busyEnd]').value
  }));
  commit(s=>Object.assign(s.settings,values));closeSheet();toast('Study hours saved');
}
function showAISettings(){
  openSheet('ai-settings','AI account','<form id="ai-account"><p class="small">Your device stores the key. Asking the tutor sends your question and selected course context to Anthropic.</p>'+
    input(ui.hasKey?'Replacement API key (optional)':'Anthropic API key','secret','password','','autocomplete="off"')+
    input('Model ID','model','text',state.settings.aiModel||'claude-haiku-4-5','required maxlength="120"')+
    (ui.hasKey?button('remove-key','Remove saved key','danger'):'')+formEnd('Save AI settings')+'</form>');
}
const settingsForms={
  'hours-form':saveHours,
  'ai-account':async form=>{
    const secret=form.elements.secret.value.trim(),model=form.elements.model.value.trim();
    if(!model)throw new Error('Enter a model ID.');
    if(secret){await nativeCall('setSecret',{key:'aiKey',value:secret});ui.hasKey=true;}
    commit(s=>{s.settings.aiModel=model;},{planChanged:false});closeSheet();toast('AI settings saved');
  }
};
const settingsActions={
  'add-period':()=>$('#periods').insertAdjacentHTML('beforeend',busyRow({days:[1],start:'09:00',end:'10:00',title:''})),
  'remove-period':(_,button)=>button.closest('fieldset').remove(),
  'remove-key':async()=>{await nativeCall('setSecret',{key:'aiKey',value:''});ui.hasKey=false;render();showAISettings();},
  'reminder-switch':async()=>{const enabled=!state.settings.reminders;await syncReminders(enabled,enabled);commit(s=>{s.settings.reminders=enabled;},{planChanged:false});showSettings();},
  'privacy-info':()=>openSheet('privacy','Privacy','<p class="body-copy">Your planner stays on this device. Classroom sync reads your Google courses. AI requests send the materials shown in the form to Anthropic. You can remove your key, disconnect Google, or erase this planner in Settings.</p>'),
  'confirm-erase':()=>openSheet('erase','Erase this planner?','<p>This deletes all saved subjects, tasks, study history, credentials and app-managed materials from this installation.</p><div class="buttons">'+button('settings','Keep my data')+button('erase-now','Erase everything','danger')+'</div><p class="error"></p>'),
  'erase-now':async()=>{cancelClassroomSync();if(nativeApp)await nativeCall('clearData');localStorage.removeItem(key);location.reload();}
};
