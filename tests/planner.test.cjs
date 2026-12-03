'use strict';
process.env.TZ = 'America/New_York';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const Planner = require('../web/planner.js');

const monday = new Date(2026, 0, 5, 8);
function state(tasks, settings = {}) {
  const value = Planner.createInitialState(monday);
  Object.assign(value.settings, {
    semesterStart: '2026-01-05', semesterEnd: '2026-01-09', studyStart: '09:00', studyEnd: '11:00'
  }, settings);
  value.tasks = tasks.map((task, i) => ({id: String(i), title: 'Chapter ' + i, minutes: 30, ...task}));
  return value;
}
const slots = result => result.blocks.map(b => [b.taskId, b.date, b.start, b.minutes]);

test('starts with empty student data and recovers invalid persisted fields without mutating the input', () => {
  const initial = Planner.createInitialState(monday);
  for (const key of ['subjects', 'tasks', 'resources', 'notices']) assert.deepEqual(initial[key], []);
  assert.deepEqual(Planner.plan(initial, monday).blocks, []);
  const raw = {settings: {sleepStart: '28:77', routine: null, studyDays: [], custom: 'keep'},
    subjects: null, tasks: [{id: 't', title: 'Intro', minutes: '45', due: '2026-02-30', done: false}, null, {id: 't'}]};
  const original = JSON.stringify(raw);
  const normalized = Planner.normalizeState(raw, monday);
  assert.equal(normalized.tasks.length, 1);
  assert.equal(normalized.settings.custom, 'keep');
  assert.deepEqual(normalized.settings.studyDays, []);
  assert.equal(normalized.tasks[0].due, initial.settings.semesterEnd);
  assert.equal(normalized.tasks[0].minutes, 45);
  assert.equal(normalized.settings.sleepStart, '23:00');
  Planner.plan(raw, monday);
  assert.equal(JSON.stringify(raw), original);
});

test('fits flexible work around a student-selected appointment, even if flexible task is listed first', () => {
  const result = Planner.plan(state([
    {id: 'notes', minutes: 60}, {id: 'lab', minutes: 30, preferredDate: '2026-01-05', preferredTime: '09:30'}
  ]), monday);
  assert.deepEqual(slots(result), [
    ['notes', '2026-01-05', 540, 30], ['lab', '2026-01-05', 570, 30], ['notes', '2026-01-05', 600, 30]
  ]);
  assert.deepEqual(result.unscheduled, []);
});

test('does not double-book appointments or place them before their requested start', () => {
  const result = Planner.plan(state([
    {preferredDate: '2026-01-05', preferredTime: '09:30'}, {preferredDate: '2026-01-05', preferredTime: '09:30'}
  ]), monday);
  assert.deepEqual(slots(result), [['0', '2026-01-05', 570, 30], ['1', '2026-01-05', 600, 30]]);
  assert.equal(result.blocks[1].moved, true);
});

test('recovers missed tasks into current free time, observing recurring routine and seconds', () => {
  const result = Planner.plan(state([{id: 'missed', due: '2026-01-04', minutes: 45}], {
    routine: [{days: [1], start: '09:00', end: '09:45'}]
  }), new Date(2026, 0, 5, 9, 50, 12));
  assert.deepEqual(slots(result), [['missed', '2026-01-05', 591, 30], ['missed', '2026-01-05', 621, 15]]);
  assert.equal(result.blocks[0].late, true);
  assert.ok(result.warnings.some(w => w.kind === 'overdue'));
});

test('honors a Classroom time of day, inherited parent deadline, and partial completion', () => {
  const result = Planner.plan(state([
    {id: 'semester', level: 'semester', minutes: 500},
    {id: 'unit', level: 'week', parentId: 'semester', due: '2026-01-05', dueTime: '09:20'},
    {id: 'read', parentId: 'unit', minutes: 40, completedMinutes: 10},
    {id: 'quiz', parentId: 'unit', minutes: 10, done: true}
  ]), monday);
  assert.deepEqual(slots(result), [['read', '2026-01-05', 540, 20]]);
  assert.deepEqual(result.progress.semester, {done: 1, total: 2, completedMinutes: 20, minutes: 50});
  assert.equal(result.unscheduled[0].minutes, 10);
});

test('finishing a target excludes its subtree and marks all leaves complete', () => {
  const result = Planner.plan(state([{id: 'goal', done: true}, {id: 'read', parentId: 'goal'}]), monday);
  assert.deepEqual(result.blocks, []);
  assert.deepEqual(result.progress.read, {done: 1, total: 1, completedMinutes: 30, minutes: 30});
});

test('reordering and moving tasks changes the plan; equal deadlines honor order', () => {
  const result = Planner.plan(state([
    {id: 'later', order: 3}, {id: 'first', order: 1}, {id: 'tuesday', order: 0, preferredDate: '2026-01-06'}
  ]), monday);
  assert.deepEqual(slots(result), [
    ['first', '2026-01-05', 540, 30], ['later', '2026-01-05', 570, 30], ['tuesday', '2026-01-06', 540, 30]
  ]);
});

test('uses semester and sleep boundaries and overnight routines across weekdays', () => {
  const result = Planner.plan(state([{minutes: 180}], {
    semesterStart: '2026-01-06', semesterEnd: '2026-01-08', studyStart: '22:00', studyEnd: '02:00',
    studyDays: [1, 2], sleepStart: '23:00', sleepEnd: '00:30',
    routine: [{days: [1], start: '22:30', end: '01:30'}]
  }), monday);
  assert.deepEqual(slots(result), [
    ['0', '2026-01-06', 90, 30], ['0', '2026-01-06', 1320, 30], ['0', '2026-01-06', 1350, 30],
    ['0', '2026-01-07', 30, 30], ['0', '2026-01-07', 60, 30], ['0', '2026-01-07', 90, 30]
  ]);
});

test('reports unschedulable work without losing tasks or scheduling into sleep', () => {
  const value = state([{minutes: 150, due: '2026-01-05'}], {sleepStart: '09:00', sleepEnd:'10:00'});
  const plan = Planner.plan(value, monday);
  assert.equal(plan.blocks.reduce((n, b) => n + b.minutes, 0), 60);
  assert.equal(plan.unscheduled[0].minutes, 90);
  assert.match(plan.unscheduled[0].reason, /extend/i);
  const expired = Planner.plan(value, new Date(2026, 0, 12));
  assert.deepEqual(expired.blocks, []);
  assert.equal(expired.unscheduled[0].minutes, 150);
});

test('handles a cyclic or missing parent link without recursive failures', () => {
  const result = Planner.plan(state([
    {id: 'a', parentId: 'b'}, {id: 'b', parentId: 'a'}, {id: 'c', parentId: 'missing'}
  ]), monday);
  assert.equal(result.blocks.length, 2);
  assert.equal(result.progress.c.total, 1);
  assert.equal(result.progress.b.total, 1);
});

test('maintains local dates through both clock changes and never books the spring gap', () => {
  assert.equal(Planner.addDays('2026-03-07', 2), '2026-03-09');
  assert.equal(Planner.addDays('2026-11-02', -2), '2026-10-31');
  const sunday = new Date(2026, 2, 8, 0);
  const result = Planner.plan(state([{minutes: 180}], {
    semesterStart: '2026-03-08', semesterEnd: '2026-03-08', studyStart: '01:00', studyEnd: '04:00',
    sleepStart: '23:00', sleepEnd: '00:00', sessionMinutes: 120
  }), sunday);
  assert.deepEqual(slots(result), [['0', '2026-03-08', 60, 60], ['0', '2026-03-08', 180, 60]]);
  assert.equal(result.unscheduled[0].minutes, 60);
});

test('does not schedule past instants during a repeated fall hour', () => {
  const now = new Date('2026-11-01T01:30:00-05:00');
  const result = Planner.plan(state([{minutes: 30}], {
    semesterStart: '2026-11-01', semesterEnd: '2026-11-01', studyStart: '01:00', studyEnd: '04:00',
    sleepStart: '23:00', sleepEnd: '00:00'
  }), now);
  assert.equal(result.blocks[0].start, 120);
});

test('extracts usable topics in source order and deduplicates line or bullet lists', () => {
  assert.deepEqual(Planner.parseSyllabus('Course outline:\n1. Arrays\n2. Trees • Graphs; arrays\nhttps://example.org'),
    ['Arrays', 'Trees', 'Graphs']);
});

test('conserves minutes and never overlaps blocks for a semester-sized schedule', () => {
  const tasks = Array.from({length: 240}, (_, i) => ({id: String(i), minutes: 15 + (i * 7) % 60,
    completedMinutes: i % 15, preferredDate: i % 12 === 0 ? '2026-02-05' : ''}));
  const result = Planner.plan(state(tasks, {semesterEnd: '2026-04-30', studyDays: [1, 2, 3, 4, 5]}), monday);
  const allocated = new Map();
  const previous = new Map();
  for (const b of result.blocks) {
    assert.ok(b.start >= (previous.get(b.date) || 0));
    previous.set(b.date, b.start + b.minutes);
    allocated.set(b.taskId, (allocated.get(b.taskId) || 0) + b.minutes);
  }
  for (const u of result.unscheduled) allocated.set(u.taskId, (allocated.get(u.taskId) || 0) + u.minutes);
  for (const t of tasks) assert.equal(allocated.get(t.id), t.minutes - t.completedMinutes);
});

test('retains saved schedule anchor and study history on reload', () => {
  const raw=state([]);
  raw.scheduleAnchor=monday.getTime();
  raw.history=[{id:'session',minutes:25}];
  const restored=Planner.normalizeState(raw,monday);
  assert.equal(restored.scheduleAnchor,raw.scheduleAnchor);
  assert.deepEqual(restored.history,raw.history);
});

test('waits until the actual deadline passes before rescheduling late work', () => {
  const result=Planner.plan(state([{due:'2026-01-05',dueTime:'10:00'}]),new Date(2026,0,5,9,59,58));
  assert.equal(result.blocks.length,0);
  assert.ok(!result.warnings.some(w=>w.kind==='overdue'));
});

test('handles a long fully occupied study calendar without scanning every date', () => {
  const result=Planner.plan(state([{minutes:90}],{semesterEnd:'9999-12-31',studyDays:[]}),monday);
  assert.equal(result.unscheduled[0].minutes,90);
});
