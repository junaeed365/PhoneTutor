'use strict';
const navItems=[['today','Today'],['planner','Planner'],['library','Library'],['tutor','Tutor']];
function header(eyebrow,title,action=''){
  return '<div class="heading"><div><p class="eyebrow">'+escapeHtml(eyebrow)+'</p><h1>'+escapeHtml(title)+'</h1></div>'+action+'</div>';
}
function sectionHead(title,action=''){return '<div class="section-head"><h2>'+escapeHtml(title)+'</h2>'+action+'</div>';}
function emptyCard(sym,title,detail,action=''){return '<div class="empty"><span class="tile-icon">'+icon(sym)+'</span><div><h3>'+escapeHtml(title)+'</h3><p class="small">'+escapeHtml(detail)+'</p>'+action+'</div></div>';}
function actionRow(act,title,detail,sym,tint='',id=''){
  return '<button type="button" class="action-row" data-act="'+act+'" '+idAttr(id)+'><span class="tile-icon '+tint+'">'+icon(sym)+'</span><span><strong>'+escapeHtml(title)+'</strong><small>'+escapeHtml(detail)+'</small></span><span class="row-end">'+icon('next')+'</span></button>';
}
function segment(act,items,active){return '<div class="segment">'+items.map(([v,label])=>'<button aria-pressed="'+(v===active)+'" data-act="'+act+'" '+idAttr(v)+' class="'+(v===active?'active':'')+'">'+escapeHtml(label)+'</button>').join('')+'</div>';}
function sessionList(day){
  const blocks=schedule.blocks.filter(b=>b.date===day), logs=logEntries().filter(l=>l.date===day);
  if(!blocks.length && !logs.length)return emptyCard('clock','No sessions scheduled',day===today()?'Add a task or bring in a syllabus to plan your time.':'Your available hours and upcoming tasks shape this day.',button('task','Add a task','text-btn','plus'));
  return '<div class="rows">'+blocks.map(b=>{
    const t=taskBy(b.taskId);if(!t)return '';
    const meta=minuteLabel(b.start)+' · '+duration(b.minutes)+(subjectBy(t.subjectId)?' · '+subjectBy(t.subjectId).name:'');
    return '<div class="row"><button class="check" data-act="log-block" '+idAttr(t.id)+' data-min="'+b.minutes+'" aria-label="Complete session for '+escapeHtml(t.title)+'"><span></span></button><button class="row-main" data-act="detail" '+idAttr(t.id)+'><strong>'+escapeHtml(t.title)+'</strong><small>'+escapeHtml(meta)+'</small></button>'+(b.late?'<span class="mini-tag">Overdue</span>':'')+'</div>';
  }).join('')+logs.map(l=>'<div class="row done"><span class="check done"><span>'+icon('check')+'</span></span><div class="row-main"><strong class="row-title">'+escapeHtml(l.title)+'</strong><small>'+escapeHtml(duration(l.minutes))+' studied</small></div></div>').join('')+'</div>';
}
function taskRows(items){
  if(!items.length)return emptyCard('list','No tasks here yet','Create a task for a day, a week, or your semester.',button('task','Add a task','text-btn','plus'));
  return '<div class="rows">'+sortedTasks(items).map(t=>{
    const p=schedule.progress[t.id], group=state.tasks.some(c=>c.parentId===t.id);
    const done=t.done||Boolean(p?.total&&p.done===p.total);
    const details=[subjectBy(t.subjectId)?.name||'General study',group?p.done+' of '+p.total+' tasks':duration(t.minutes),t.due?'Due '+niceDate(t.due):''].filter(Boolean).join(' · ');
    return '<button class="row '+(done?'done':'')+'" data-act="detail" '+idAttr(t.id)+'><span class="tile-icon '+(group?'lilac':'')+'">'+icon(done?'check':group?'target':'list')+'</span><span class="row-main"><strong class="row-title">'+escapeHtml(t.title)+'</strong><small>'+escapeHtml(details)+'</small></span><span class="row-end">'+icon('next')+'</span></button>';
  }).join('')+'</div>';
}
function homeView(){
  const d=today(), next=schedule.blocks[0], t=next&&taskBy(next.taskId);
  const wk=Planner.startOfWeek(d), end=Planner.addDays(wk,6), logs=logEntries().filter(l=>l.date>=wk&&l.date<=end);
  const studied=logs.reduce((s,l)=>s+l.minutes,0), planned=schedule.blocks.filter(b=>b.date>=wk&&b.date<=end).reduce((s,b)=>s+b.minutes,0);
  const hasTasks=state.tasks.length>0;
  const heroTitle=t?t.title:hasTasks?'Your next chapter':'Start with your syllabus.';
  const heroDesc=t?[(next.date===d?'Today':niceDate(next.date)),minuteLabel(next.start),duration(next.minutes),subjectBy(t.subjectId)?.name].filter(Boolean).join(' · '):hasTasks?'Review your targets or add the next topic you want to study.':'Turn your topics into study sessions that fit your week.';
  const hero='<section class="hero"><div class="hero-copy"><p class="eyebrow">'+icon(t?'clock':'spark')+(t?'Next study session':'Semester planning')+'</p><h3>'+escapeHtml(heroTitle)+'</h3><p class="small">'+escapeHtml(heroDesc)+'</p>'+button(t?'detail':hasTasks?'task':'syllabus',t?'View session':hasTasks?'Add a task':'Add syllabus','btn',t?'arrow':'plus',t?.id||'')+'</div><div class="art-wrap"><img src="assets/study-desk.webp" class="hero-art" width="600" height="600" alt=""></div></section>';
  let warning=schedule.unscheduled.length?'<div class="notice"><strong>'+schedule.unscheduled.length+' '+(schedule.unscheduled.length===1?'task needs':'tasks need')+' more study time.</strong><button data-act="show-backlog">Review schedule</button></div>':'';
  const week='<section class="week-card"><p class="eyebrow">Weekly progress</p><div class="progress-label"><span class="stat">'+escapeHtml(duration(studied))+'</span><span class="small">studied</span></div><div class="meter" role="progressbar" aria-label="Weekly study progress" aria-valuemin="0" aria-valuemax="'+Math.max(1,studied+planned)+'" aria-valuenow="'+studied+'"><span style="width:'+(studied+planned?Math.round(studied*100/(studied+planned)):0)+'%"></span></div><p class="small">'+(planned?escapeHtml(duration(planned))+' still scheduled this week.':studied?'All scheduled sessions complete.':'No study time planned this week.')+'</p></section>';
  return header(niceDate(d,{weekday:'long',month:'long',day:'numeric'}),'Study desk')+hero+warning+'<div class="home-grid"><section>'+sectionHead('Today’s sessions',button('planner-today','View planner','text-btn','arrow'))+sessionList(d)+'</section><div class="stack">'+week+actionRow('classroom','Classroom',ui.connected?'View notices and sync coursework':'Bring in notices and due dates','classroom','sand')+'</div></div>';
}
function plannerView(){
  let body='';
  if(ui.planView==='week'){
    const first=Planner.startOfWeek(ui.day), last=Planner.addDays(first,6);
    const days=Array.from({length:7},(_,i)=>Planner.addDays(first,i));
    body='<div class="week-control"><button class="icon-plain" data-act="step-week" data-id="-1" aria-label="Previous week">'+icon('back')+'</button><strong>'+escapeHtml(niceDate(first)+' – '+niceDate(last,{month:'short',day:'numeric',year:'numeric'}))+'</strong><button class="icon-plain" data-act="step-week" data-id="1" aria-label="Next week">'+icon('next')+'</button></div><div class="weekdays">'+days.map(d=>'<button class="'+(d===ui.day?'picked':'')+'" data-act="day" '+idAttr(d)+' aria-label="'+escapeHtml(niceDate(d,{weekday:'long',month:'long',day:'numeric'}))+'" aria-pressed="'+(d===ui.day)+'"><span>'+niceDate(d,{weekday:'short'})+'</span><strong>'+asDate(d).getDate()+'</strong><i class="dot '+(schedule.blocks.some(b=>b.date===d)||logEntries().some(l=>l.date===d)?'on':'')+'"></i></button>').join('')+'</div><section class="section">'+sectionHead(ui.day===today()?'Today’s sessions':niceDate(ui.day,{weekday:'long',month:'short',day:'numeric'}),button('planner-today','Today','text-btn','today'))+sessionList(ui.day)+'</section>';
  }else if(ui.planView==='tasks'){
    body='<section class="section">'+sectionHead('All tasks',button('syllabus','Add syllabus','text-btn','plus'))+taskRows(state.tasks)+'</section>';
  }else if(ui.planView==='goals'){
    body='<section class="section">'+sectionHead('Semester targets')+taskRows(state.tasks.filter(t=>t.level==='semester'))+'</section><section class="section">'+sectionHead('Weekly targets')+taskRows(state.tasks.filter(t=>t.level==='week'))+'</section>';
  }else{
    body='<section class="section">'+sectionHead('Needs time')+(schedule.unscheduled.length?'<div class="rows">'+schedule.unscheduled.map(x=>'<button class="row" data-act="detail" '+idAttr(x.taskId)+'><span class="row-main"><strong>'+escapeHtml(taskBy(x.taskId)?.title)+'</strong><small>'+escapeHtml(duration(x.minutes)+' · '+x.reason)+'</small></span>'+icon('next')+'</button>').join('')+'</div>':emptyCard('check','Everything fits','All pending tasks fit inside your study hours.'))+'</section>';
  }
  return '<div class="one-column">'+header('Your schedule','Planner',button('task','Add task','btn','plus'))+segment('plan-view',[['week','Week'],['tasks','Tasks'],['goals','Targets'],['backlog','Needs time']],ui.planView)+body+'<div class="section">'+actionRow('routine','Study hours','Set your semester, free time, classes and sleep','clock')+'</div></div>';
}
function libraryView(){
  const subjects=ui.libraryView==='subjects';
  let list;
  if(subjects)list=state.subjects.length?'<div class="rows">'+state.subjects.map((s,i)=>{
    const count=state.tasks.filter(t=>t.subjectId===s.id && t.level==='day').length;
    const files=state.resources.filter(r=>r.subjectId===s.id).length;
    return '<button class="row" data-act="subject-detail" '+idAttr(s.id)+'><span class="tile-icon '+['','lilac','sand','rose'][i%4]+'">'+icon('book')+'</span><span class="row-main"><strong>'+escapeHtml(s.name)+'</strong><small>'+count+' daily '+(count===1?'task':'tasks')+' · '+files+' '+(files===1?'resource':'resources')+'</small></span>'+icon('next')+'</button>';
  }).join('')+'</div>':emptyCard('book','Your subjects live here','Add a syllabus or create a subject for your notes and resources.',button('subject','Create subject','text-btn','plus'));
  else list=state.resources.length?'<div class="rows">'+state.resources.map(r=>'<button class="row" data-act="resource-detail" '+idAttr(r.id)+'><span class="tile-icon '+(r.url?'sand':'lilac')+'">'+icon(r.url?'link':'file')+'</span><span class="row-main"><strong>'+escapeHtml(r.title)+'</strong><small>'+escapeHtml(subjectBy(r.subjectId)?.name||'General study')+' · '+(r.url?'Link':r.uri?'File':'Notes')+'</small></span>'+icon('next')+'</button>').join('')+'</div>':emptyCard('library','Keep your materials together','Save a book, a reference link, or chapter notes to use with your tasks.');
  return '<div class="one-column">'+header('Study materials','Library',button(subjects?'syllabus':'resource',subjects?'Add syllabus':'Add resource','btn','plus'))+segment('library-view',[['subjects','Subjects'],['resources','Resources']],ui.libraryView)+'<section class="section">'+sectionHead(subjects?'Your subjects':'Saved resources',subjects?button('subject','New subject','text-btn','plus'):'')+list+'</section></div>';
}
function tutorView(){
  const chat=ui.chat.map((m,index)=>'<div class="panel"><p class="eyebrow">'+(m.role==='user'?'You':'PhoneTutor')+'</p><p class="answer">'+escapeHtml(m.content)+'</p>'+(m.role==='assistant'?contentReport('reply',index):'')+'</div>').join('');
  return '<div class="one-column">'+header('Personal study support','Tutor',button('ai-settings','AI settings','secondary','settings'))+
    '<section class="tutor-card"><p class="eyebrow">Study partner</p><h2>What are you working on?</h2><p class="small">'+(ui.hasKey?'Ask for an explanation, a practice question, or help working through a topic.':'Connect your Anthropic API key to ask a question about your course.')+'</p></section>'+
    (ui.hasKey?'<form id="tutor-form" class="panel tutor-input">'+select('Subject context','subjectId',subjectsOptions(ui.subjectFilter,'No subject context'))+textArea('Your question','question',ui.question||'','required maxlength="4000" placeholder="Explain this topic with an example…"')+'<p class="hint">Your question, recent conversation and selected subject context will be sent to Anthropic.</p><p class="error" role="alert"></p><button class="btn" '+(ui.chatBusy?'disabled':'')+'>'+(ui.chatBusy?'Asking your tutor…':'Ask tutor')+'</button></form>':'<div class="section">'+actionRow('ai-settings','Connect AI tutor','Use your own API account','spark','lilac')+'</div>')+
    (chat?'<section class="section">'+sectionHead('Conversation',button('clear-chat','Clear','text-btn'))+'<div class="stack">'+chat+'</div></section>':'')+
    '<section class="section">'+sectionHead('Study on your own')+actionRow('practice','Recall practice','Turn a topic from your plan into a self-test','pencil','sand')+'</section></div>';
}
function render(){
  $('#content').innerHTML=({today:homeView,planner:plannerView,library:libraryView,tutor:tutorView}[ui.tab]||homeView)();
  $('#tabs').innerHTML=navItems.map(([id,name])=>'<button data-act="nav" '+idAttr(id)+' class="'+(ui.tab===id?'active':'')+'" '+(ui.tab===id?'aria-current="page"':'')+'><span class="navicon">'+icon(id)+'</span>'+name+'</button>').join('');
  document.title='PhoneTutor · '+(navItems.find(x=>x[0]===ui.tab)?.[1]||'Study desk');
}
