/* Shared, deterministic calendar calculations for the Android and iOS clients. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.Planner = api;
})(typeof window === 'undefined' ? null : window, function () {
  'use strict';

  const dayMinutes = 1440;
  const allDays = [0, 1, 2, 3, 4, 5, 6];
  const pad = n => String(n).padStart(2, '0');

  function dateKey(date) {
    return [String(date.getFullYear()).padStart(4, '0'), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
  }

  // Noon-based calendar arithmetic remains on the intended local day across DST.
  function atNoon(key) {
    const [year, month, day] = key.split('-').map(Number);
    return new Date(year, month - 1, day, 12);
  }

  function startOfWeek(day) {
    const daysSinceMonday = (atNoon(day).getDay() + 6) % 7;
    return addDays(day, -daysSinceMonday);
  }

  function validDate(key) {
    return typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) && dateKey(atNoon(key)) === key;
  }

  function addDays(key, count) {
    const date = atNoon(key);
    date.setDate(date.getDate() + count);
    return dateKey(date);
  }

  function clockMinutes(clock) {
    if (typeof clock !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) return null;
    return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
  }

  function daysOfWeek(value, fallback) {
    return Array.isArray(value)
      ? [...new Set(value.filter(day => Number.isInteger(day) && day >= 0 && day <= 6))].sort()
      : [...fallback];
  }

  function integer(value, fallback, min, max) {
    const n = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  }

  function createInitialState(now = new Date()) {
    const start = dateKey(now);
    return {
      version: 1,
      settings: {
        semesterStart: start, semesterEnd: addDays(start, 111),
        studyDays: [...allDays], studyStart: '18:00', studyEnd: '21:00',
        sleepStart: '23:00', sleepEnd: '07:00', sessionMinutes: 30, routine: []
      },
      subjects: [], tasks: [], resources: [], notices: []
    };
  }

  function entities(items) {
    const known = new Set();
    if (!Array.isArray(items)) return [];
    return items.filter(item => {
      if (!item || typeof item.id !== 'string' || !item.id.trim() || known.has(item.id)) return false;
      known.add(item.id);
      return true;
    }).map(item => ({...item}));
  }

  function normalizeState(raw, now = new Date()) {
    const empty = createInitialState(now);
    const source = raw && typeof raw === 'object' ? raw : {};
    const settings = {...empty.settings, ...source.settings};
    if (!validDate(settings.semesterStart)) settings.semesterStart = empty.settings.semesterStart;
    if (!validDate(settings.semesterEnd)) settings.semesterEnd = addDays(settings.semesterStart, 111);
    for (const key of ['studyStart', 'studyEnd', 'sleepStart', 'sleepEnd']) {
      if (clockMinutes(settings[key]) === null) settings[key] = empty.settings[key];
    }
    settings.studyDays = daysOfWeek(settings.studyDays, allDays);
    settings.sessionMinutes = integer(settings.sessionMinutes, 30, 1, dayMinutes);
    settings.routine = (Array.isArray(settings.routine) ? settings.routine : [])
      .filter(item => item && clockMinutes(item.start) !== null && clockMinutes(item.end) !== null)
      .map(item => ({...item, days: daysOfWeek(item.days, [])}));
    const tasks = entities(source.tasks).map((task, index) => {
      const minutes = integer(task.minutes, 30, 1, 525600);
      return {
        ...task, title: String(task.title || 'Study task'), subjectId: task.subjectId || '',
        level: ['day', 'week', 'semester'].includes(task.level) ? task.level : 'day',
        minutes, completedMinutes: integer(task.completedMinutes, 0, 0, minutes),
        done: task.done === true, due: validDate(task.due) ? task.due : settings.semesterEnd,
        dueTime: clockMinutes(task.dueTime) !== null ? task.dueTime : '',
        preferredDate: validDate(task.preferredDate) ? task.preferredDate : '',
        preferredTime: clockMinutes(task.preferredTime) !== null ? task.preferredTime : '',
        order: Number.isFinite(task.order) ? task.order : index
      };
    });
    return {...empty, ...source, version: 1, settings, tasks,
      subjects: entities(source.subjects), resources: entities(source.resources), notices: entities(source.notices)};
  }

  // An overnight window belongs to the weekday on which it starts.
  function windows(days, from, to, weekday) {
    const start = clockMinutes(from), end = clockMinutes(to);
    const today = days.includes(weekday);
    if (start === end) return [];
    if (start < end) return today ? [[start, end]] : [];
    const result = [];
    if (end > 0 && days.includes((weekday + 6) % 7)) result.push([0, end]);
    if (today) result.push([start, dayMinutes]);
    return result;
  }

  function subtract(ranges, start, end) {
    const result = [];
    for (const [a, b] of ranges) {
      if (end <= a || start >= b) result.push([a, b]);
      else {
        if (a < start) result.push([a, start]);
        if (end < b) result.push([end, b]);
      }
    }
    return result;
  }

  function localTime(day, minute) {
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minute);
  }

  // On a clock-change day, never offer nonexistent wall times or count a
  // repeated hour twice. Break sessions at the transition.
  function validWallRanges(day, ranges, earliest) {
    const result = [];
    for (const [start, end] of ranges) {
      let range = null;
      let lastEpoch;
      for (let i = start; i < end; i++) {
        const local = localTime(day, i), epoch = local.getTime();
        if (local.getHours() * 60 + local.getMinutes() !== i || epoch < earliest) {
          range = null;
          continue;
        }
        if (!range || epoch !== lastEpoch + 60000) {
          range = [i, i + 1];
          result.push(range);
        } else range[1] = i + 1;
        lastEpoch = epoch;
      }
    }
    return result;
  }

  function weekdayRanges(settings, weekday) {
    let ranges = windows(settings.studyDays, settings.studyStart, settings.studyEnd, weekday);
    const blocked = windows(allDays, settings.sleepStart, settings.sleepEnd, weekday);
    for (const item of settings.routine) blocked.push(...windows(item.days, item.start, item.end, weekday));
    for (const [start, end] of blocked) ranges = subtract(ranges, start, end);
    return ranges;
  }

  function freeRanges(key, week, now, today, earliestMinute) {
    const day = atNoon(key), ranges = week[day.getDay()];
    const midnight = localTime(day, 0), nextMidnight = localTime(day, dayMinutes);
    if (midnight.getHours() !== 0 || nextMidnight - midnight !== 86400000) {
      return validWallRanges(day, ranges, key === today ? now.getTime() : -Infinity);
    }
    return key === today ? subtract(ranges, 0, earliestMinute) : ranges;
  }

  function earliestDeadline(a, b) {
    return a.date < b.date || (a.date === b.date && a.minute <= b.minute) ? a : b;
  }

  // Imported or edited data can have missing parents or cyclic links. Cut a
  // cycle once and walk each resulting tree without recursive stack growth.
  function hierarchy(tasks, semesterEnd) {
    const byId = new Map(tasks.map(task => [task.id, task]));
    const parent = new Map(tasks.filter(task => byId.has(task.parentId)).map(task => [task.id, task.parentId]));
    const checked = new Set();
    for (const {id} of tasks) {
      const path = new Set();
      let current = id;
      while (parent.has(current) && !checked.has(current)) {
        path.add(current);
        if (path.has(parent.get(current))) { parent.delete(current); break; }
        current = parent.get(current);
      }
      for (const item of path) checked.add(item);
    }
    const children = new Map(), queue = [];
    for (const task of tasks) {
      if (!parent.has(task.id)) queue.push(task);
      else {
        const p = parent.get(task.id);
        if (!children.has(p)) children.set(p, []);
        children.get(p).push(task);
      }
    }
    const deadlines = new Map(), completed = new Map(), progress = Object.create(null);
    for (let i = 0; i < queue.length; i++) {
      const task = queue[i], p = parent.get(task.id);
      deadlines.set(task.id, earliestDeadline(deadlines.get(p) || {date: semesterEnd, minute: dayMinutes},
        {date: task.due, minute: clockMinutes(task.dueTime) ?? dayMinutes}));
      completed.set(task.id, !!completed.get(p) || task.done);
      for (const child of children.get(task.id) || []) queue.push(child);
    }
    for (let i = queue.length - 1; i >= 0; i--) {
      const task = queue[i], group = children.get(task.id);
      if (group) {
        const sum = {done: 0, total: 0, completedMinutes: 0, minutes: 0};
        for (const child of group) for (const key of Object.keys(sum)) sum[key] += progress[child.id][key];
        progress[task.id] = sum;
      } else {
        const minutes = completed.get(task.id) ? task.minutes : task.completedMinutes;
        progress[task.id] = {done: Number(minutes >= task.minutes), total: 1, completedMinutes: minutes, minutes: task.minutes};
      }
    }
    return {children, deadlines, progress};
  }

  function plan(input, now = new Date()) {
    const {tasks, settings} = normalizeState(input, now);
    const {children, deadlines, progress} = hierarchy(tasks, settings.semesterEnd);
    const today = dateKey(now);
    const start = settings.semesterStart > today ? settings.semesterStart : today;
    const currentMinute = now.getHours() * 60 + now.getMinutes() + Number(now.getSeconds() + now.getMilliseconds() > 0);
    const warnings = [], blocks = [], unscheduled = [], available = new Map();
    const week = allDays.map(day => weekdayRanges(settings, day));
    const openWeek = week.some(ranges => ranges.length);
    const work = [];
    for (const task of tasks) {
      const minutes = progress[task.id].minutes - progress[task.id].completedMinutes;
      if (children.has(task.id) || !minutes) continue;
      const due = deadlines.get(task.id);
      const overdue = due.date < today || (due.date === today && localTime(atNoon(today), due.minute) <= now);
      const firstDay = task.preferredDate > start ? task.preferredDate : start;
      const firstMinute = task.preferredDate === firstDay ? clockMinutes(task.preferredTime) ?? 0 : 0;
      work.push({task, remaining: minutes, due, overdue, firstDay, firstMinute});
    }

    // Reserve one session at each requested start before filling flexible work.
    // This keeps morning spillover from taking another task's appointment.
    function allocate(item, firstSessionOnly) {
      if (!openWeek) return;
      let key = item.firstDay;
      const end = item.overdue ? settings.semesterEnd : item.due.date;
      while (key <= end && item.remaining) {
        if (!available.has(key)) available.set(key, freeRanges(key, week, now, today, currentMinute));
        const lower = key === item.firstDay ? item.firstMinute : 0;
        const upper = !item.overdue && key === item.due.date ? item.due.minute : dayMinutes;
        const ranges = available.get(key);
        for (const [a, b] of ranges) {
          let cursor = Math.max(a, lower);
          const limit = Math.min(b, upper);
          while (cursor < limit && item.remaining) {
            const minutes = Math.min(item.remaining, settings.sessionMinutes, limit - cursor);
            if (item.moved === undefined) {
              const requested = item.task.preferredDate;
              const requestedTime = clockMinutes(item.task.preferredTime);
              item.moved = item.overdue || Boolean(requested && (key > requested ||
                (key === requested && requestedTime !== null && cursor > requestedTime)));
            }
            blocks.push({taskId: item.task.id, date: key, start: cursor, minutes, late: item.overdue, moved: item.moved});
            available.set(key, subtract(available.get(key), cursor, cursor + minutes));
            cursor += minutes;
            item.remaining -= minutes;
            if (firstSessionOnly) {
              item.firstDay = key;
              item.firstMinute = cursor;
              return;
            }
          }
        }
        if (key === end) break;
        key = addDays(key, 1);
      }
    }

    const priority = (a, b) => a.due.date.localeCompare(b.due.date) || a.due.minute - b.due.minute || a.task.order - b.task.order;
    const appointments = work.filter(item => item.task.preferredDate && item.task.preferredTime);
    appointments.sort((a, b) => a.firstDay.localeCompare(b.firstDay) || a.firstMinute - b.firstMinute || priority(a, b));
    for (const item of appointments) allocate(item, true);
    work.sort(priority);
    for (const item of work) {
      allocate(item, false);
      if (item.remaining) {
        let reason = 'Add study time, shorten the task, or extend its deadline.';
        if (settings.semesterEnd < start) reason = 'Extend the semester or change its start date to make time for this task.';
        else if (item.firstDay > item.due.date && !item.overdue) reason = 'Move the preferred date earlier or extend the deadline.';
        unscheduled.push({taskId: item.task.id, minutes: item.remaining, reason});
        warnings.push({taskId: item.task.id, kind: 'capacity', message: item.remaining + ' min still need a slot. ' + reason});
      }
      if (item.overdue) warnings.push({taskId: item.task.id, kind: 'overdue',
        message: item.remaining < progress[item.task.id].minutes - progress[item.task.id].completedMinutes
          ? 'The deadline has passed. Remaining work has been moved into available study time.'
          : 'The deadline has passed and the remaining work needs a new slot.'});
    }
    blocks.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
    return {blocks, unscheduled, warnings, progress};
  }

  // Minute capacity left after existing commitments and tasks are placed.
  function studyCapacity(input, until, now = new Date()) {
    const clean = normalizeState(input, now), settings = clean.settings;
    const today = dateKey(now);
    const start = settings.semesterStart > today ? settings.semesterStart : today;
    const end = until < settings.semesterEnd ? until : settings.semesterEnd;
    if (!validDate(end) || end < start) return [];
    const week = allDays.map(day => weekdayRanges(settings, day));
    if (!week.some(day => day.length)) return [];
    const reserved = new Map();
    for (const block of plan(clean, now).blocks) {
      if (block.date <= end) reserved.set(block.date, (reserved.get(block.date) || 0) + block.minutes);
    }
    const currentMinute = now.getHours() * 60 + now.getMinutes() + Number(now.getSeconds() + now.getMilliseconds() > 0);
    const result = [];
    for (let key = start; key <= end; key = addDays(key, 1)) {
      const minutes = freeRanges(key, week, now, today, currentMinute)
        .reduce((sum,[a,b]) => sum + b - a, 0) - (reserved.get(key) || 0);
      if (minutes > 0) result.push({date:key,minutes});
      if (key === end) break;
    }
    return result;
  }

  function parseSyllabus(text) {
    const seen = new Set(), titles = [];
    for (const part of String(text || '').split(/[\n\r;•●▪]+/u)) {
      const title = part.replace(/^\s*(?:[-*–]\s+|\d+[.)]\s+)/, '').trim().replace(/\s+/g, ' ');
      if (!title || /^(?:syllabus|course outline|course content|topics|chapters)\s*:?$/i.test(title) || /^https?:\/\/\S+$/i.test(title)) continue;
      const key = title.toLowerCase();
      if (!seen.has(key)) { titles.push(title); seen.add(key); }
    }
    return titles;
  }

  return {createInitialState, normalizeState, plan, studyCapacity, parseSyllabus, dateKey, addDays, startOfWeek};
});
