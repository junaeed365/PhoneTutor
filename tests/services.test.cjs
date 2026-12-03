'use strict';
process.env.TZ='Asia/Dhaka';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const Planner=require('../web/planner.js');
const source=fs.readFileSync(path.join(__dirname,'../web/services.js'),'utf8');

function serviceHarness(handler) {
  const state=Planner.createInitialState(), ui={connected:false}, schedule={blocks:[]};
  const calls=[], commits=[];
  const context={state,ui,schedule,Planner,Date,URL,URLSearchParams,TextDecoder,Uint8Array,atob,setTimeout,clearTimeout,
    nativeApp:true,report:e=>{throw e},taskBy:id=>state.tasks.find(t=>t.id===id),
    commit:(change,opts)=>{commits.push(opts);change(state)},
    nativeCall:async(action,payload)=>{calls.push([action,payload]);return handler(action,payload)}};
  const api=vm.runInNewContext(source+'\nphoneTutorServices;',context);
  return {api,state,ui,schedule,calls,commits};
}

test('Classroom pages all resources, converts UTC midnight boundaries, preserves local changes and avoids duplicate tasks',async()=>{
  let round=0;
  const app=serviceHarness((a,p)=>{
    if(a==='classroomConnect')return true;
    const u=new URL('https://classroom.googleapis.com'+p.path);
    if(u.pathname==='/v1/courses'){
      assert.equal(u.searchParams.get('studentId'),'me');
      return u.searchParams.has('pageToken') ? {courses:[{id:'20',name:'Algorithms'}]} : {nextPageToken:'next+page/=='};
    }
    if(u.pathname.endsWith('/announcements'))return {announcements:[{id:'a',text:'Bring the workbook',updateTime:'2026-08-20T12:00:00Z'}]};
    if (u.searchParams.has('pageToken')) {
      assert.equal(u.searchParams.get('pageToken'),'space & +');
      return {courseWork:[{id:'2',title:'Undated reading'}]};
    }
    return {courseWork:[{id:'1',title:'Lab '+round,dueDate:{year:2026,month:8,day:23+round},dueTime:{hours:20}}],nextPageToken:'space & +'};
  });
  await Promise.all([app.api.syncClassroom(),app.api.syncClassroom()]);
  assert.equal(app.calls.filter(r=>r[0]==='classroomConnect').length,1);
  assert.equal(app.state.notices.length,3);assert.equal(app.state.tasks.length,1);assert.equal(app.ui.connected,true);
  const t=app.state.tasks[0]; assert.equal(t.due,'2026-08-24');assert.equal(t.dueTime,'02:00');
  t.title='My lab';t.completedMinutes=15;
  round++;
  await app.api.syncClassroom();
  assert.equal(t.title,'My lab');assert.equal(t.completedMinutes,15);assert.equal(t.due,'2026-08-25');
  assert.equal(app.state.subjects.length,1);assert.equal(app.state.tasks.length,1);
  await app.api.syncClassroom();
  assert.equal(app.commits.at(-1).planChanged,false);
  app.state.tasks.length=0;
  await app.api.syncClassroom();
  assert.equal(app.state.tasks.length,0);
});

test('Classroom leaves the existing local data intact on a failed later page or disconnect',async()=>{
  let fail=true;
  const app=serviceHarness((action,p)=>{
    if(action==='classroomConnect')return true;
    if(p.path.startsWith('/v1/courses?'))return {courses:[{id:'c',name:'Class'}]};
    if(p.path.includes('/courseWork?'))return {courseWork:[{id:'w',title:'Quiz'}]};
    if(fail)throw Error('offline');
    app.api.cancelClassroomSync();
    return {};
  });
  await assert.rejects(app.api.syncClassroom(),/offline/);
  assert.equal(app.commits.length,0);
  fail=false;
  await assert.rejects(app.api.syncClassroom(),/cancel/);
  assert.equal(app.commits.length,0);
});

test('Anthropic receives model, supported attachment and supplied references and returns validated topics',async()=>{
  let body;
  const app=serviceHarness((a,p)=>{body=p.body;assert.equal(p.path,'/v1/messages');assert.equal(p.method,'POST');
    return {content:[{type:'text',text:'```json\n[{"title":"Trees","minutes":45},{"title":"trees","minutes":30}]\n```'}]};});
  app.state.settings.aiModel='my-supported-model';
  const rows=await app.api.aiTopics({text:'Tree traversal',subject:'DSA',file:{mime:'application/pdf',base64:'YWJj'},
    refs:[{title:'Workbook',url:'https://example.org/lecture',uri:'private-local-id'}]});
  assert.equal(rows[0].minutes,45);assert.equal(rows.length,1);assert.equal(body.model,'my-supported-model');
  assert.equal(body.messages[0].content[0].type,'document');assert.equal(body.messages[0].content[0].source.media_type,'application/pdf');
  assert.match(JSON.stringify(body),/Workbook/);assert.doesNotMatch(JSON.stringify(body),/private-local-id/);
  await assert.rejects(app.api.aiTopics({text:'x',file:{base64:'YWJj',mime:'audio/wav'}}),/PDF/);
});

test('tutor transmits only the selected subject and its tagged recent history',async()=>{
  let payload;
  const app=serviceHarness((a,p)=>{payload=p.body;return {content:[{type:'text',text:'A binary tree has at most two children per node.'}]};});
  app.state.subjects.push({id:'a',name:'Algorithms',syllabus:'Tree traversal'},{id:'p',name:'Private syllabus'});
  app.state.tasks.push({id:'t',subjectId:'a',title:'Read unit 2'},{id:'p',subjectId:'p',title:'Excluded chapter'});
  await app.api.askTutor({subjectId:'a',question:'How do I traverse a tree?',history:[
    {subjectId:'p',role:'user',text:'Excluded conversation'},{subjectId:'a',role:'user',text:'Prior question'},
    {subjectId:'a',role:'assistant',text:'Prior answer'}]});
  assert.equal(payload.messages.length,3);assert.equal(payload.model,'claude-haiku-4-5');
  assert.match(JSON.stringify(payload),/Tree traversal/);assert.doesNotMatch(JSON.stringify(payload),/Private syllabus|Excluded/);
});

test('reminders serialize replacements, coalesce matching schedules, cap at 60, and clear on opt-out',async()=>{
  const sent=[];
  const app=serviceHarness(async(a,p)=>{assert.equal(a,'reminders');sent.push(p);return true;});
  app.state.tasks.push({id:'t',title:'Topic practice'});
  app.state.settings.reminders=true;
  for(let i=0;i<70;i++)app.schedule.blocks.push({taskId:'t',date:'2099-01-01',start:600+i});
  await Promise.all([app.api.syncReminders(true,true),app.api.syncReminders(true)]);
  assert.equal(sent.length,1);assert.equal(sent[0].items.length,60);assert.equal(sent[0].requestPermission,true);
  await app.api.syncReminders(false); assert.equal(sent.length,2);assert.equal(sent[1].items.length,0);
});
