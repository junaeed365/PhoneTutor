'use strict';
process.env.TZ='America/New_York';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Planner=require('../web/planner.js');
const buildOutline=require('../web/outline.js');
const now=new Date(2026,0,5,8);
function make(settings={}) {
  const s=Planner.createInitialState(now);
  Object.assign(s.settings,{semesterStart:'2026-01-05',semesterEnd:'2026-02-01',studyDays:[1],studyStart:'09:00',studyEnd:'10:00'},settings);
  return s;
}
function install(s,outline,deadline){
  s.tasks.push({id:'target',level:'semester',title:'Semester',due:deadline,minutes:1});
  for(const g of outline.groups){
    s.tasks.push({id:g.week,level:'week',title:'Week',parentId:'target',due:g.due,minutes:g.minutes});
    for(const leaf of g.topics)s.tasks.push({...leaf,title:leaf.title,id:'task-'+s.tasks.length,parentId:g.week,level:'day'});
  }
  return Planner.plan(s,now);
}

test('spreads topics across available weekdays, excluding prior work',()=>{
  const s=make();
  s.tasks.push({id:'lab',title:'Existing lab',minutes:60,preferredDate:'2026-01-05',preferredTime:'09:00',due:'2026-01-05'});
  const result=buildOutline(s,[{title:'Fractions',minutes:60},{title:'Decimals',minutes:60},{title:'Exponents',minutes:60}],s.settings.semesterEnd,now);
  assert.deepEqual(result.groups.map(g=>g.topics[0].preferredDate),['2026-01-12','2026-01-19','2026-01-26']);
  assert.deepEqual(result.groups.map(g=>g.weekNumber),[2,3,4]);
  assert.equal(result.availableMinutes,180);
  assert.equal(install(s,result,s.settings.semesterEnd).unscheduled.length,0);
});

test('splits a large topic at week boundaries without inventing additional effort',()=>{
  const s=make(),due=s.settings.semesterEnd;
  const result=buildOutline(s,[{title:'Graph search',minutes:160},{title:'Heaps',minutes:80}],due,now);
  assert.deepEqual(result.groups.map(g=>g.minutes),[60,60,60,60]);
  const leaves=result.groups.flatMap(g=>g.topics);
  assert.ok(leaves.some(t=>t.title==='Graph search · Part 3 of 3'));
  assert.deepEqual(leaves.map(t=>t.minutes),[60,60,40,20,60]);
  assert.equal(install(s,result,due).unscheduled.length,0);
});

test('retains excess minutes and all topics, including an entirely unavailable semester',()=>{
  const s=make({studyDays:[]}),due=s.settings.semesterEnd;
  const outline=buildOutline(s,[{title:'Data structures',minutes:100},{title:'Algorithms',minutes:35}],due,now);
  assert.equal(outline.unplacedMinutes,135);
  assert.equal(outline.groups[0].topics.length,2);
  assert.equal(install(s,outline,due).unscheduled.reduce((n,t)=>n+t.minutes,0),135);
});

test('links matching chapter resources and preserves the attached syllabus and general references within the subject',()=>{
  const s=make();
  s.resources=[
    {id:'book',subjectId:'cs',title:'Course workbook'}, {id:'graphs',subjectId:'cs',chapter:'Graph traversal',title:'Lab manual'},
    {id:'trees',subjectId:'cs',chapter:'Trees',title:'Slides'},{id:'other',subjectId:'physics',chapter:'Trees',title:'Text'}];
  const outline=buildOutline(s,[{title:'Graph traversal',minutes:30},{title:'Trees',minutes:30}],s.settings.semesterEnd,now,
    {subjectId:'cs',sourceResourceId:'source'});
  const [graphs,trees]=outline.groups.flatMap(g=>g.topics);
  assert.equal(graphs.resourceId,'graphs');assert.deepEqual(graphs.resourceIds,['graphs','source','book']);
  assert.deepEqual(trees.resourceIds,['trees','source','book']);
});
