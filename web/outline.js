/* Spread an ordered syllabus across genuinely free study minutes. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./planner.js'));
  else root.buildOutline = factory(root.Planner);
})(typeof window === 'undefined' ? null : window, function (planner) {
  'use strict';
  const ordinal = day => Date.parse(day+'T12:00:00Z') / 86400000;
  const ignored = new Set('a an the of for and in to on introduction chapter ch unit book lecture notes lesson part section study'.split(' '));

  function tokens(value) {
    return new Set((String(value ?? '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) || []).filter(w => !ignored.has(w)));
  }

  function match(topic, material) {
    const overlap = [...material].filter(word => topic.has(word)).length;
    return overlap ? overlap / Math.sqrt(topic.size * material.size) : 0;
  }

  // A chapter-tagged resource is specific to matching topics. Unassigned
  // whole-course readings remain available as secondary references.
  function associate(topics, resources, sourceResourceId) {
    const terms = topics.map(t => tokens(t.title));
    const candidates = resources.map(r => {
      const title = tokens(r.title), chapter = tokens(r.chapter);
      const scores = terms.map(topic => chapter.size ? match(topic,chapter)*3 : match(topic,title));
      return {id:r.id,scores,general:!r.chapter && !scores.some(x=>x>0)};
    });
    return topics.map((t,i) => {
      const specific = candidates.filter(r=>r.scores[i]>0).sort((a,b)=>b.scores[i]-a.scores[i]).map(r=>r.id);
      const ids = [...new Set([...specific,sourceResourceId,...candidates.filter(r=>r.general).map(r=>r.id)].filter(Boolean))];
      return {resourceId:ids[0] || '',resourceIds:ids};
    });
  }

  return function buildOutline(state, topics, due, now = new Date(), {subjectId='',sourceResourceId=''} = {}) {
    const day = planner.dateKey(now), start = day > state.settings.semesterStart ? day : state.settings.semesterStart;
    if (!Array.isArray(topics) || !topics.length) throw new Error('Add at least one topic.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !Number.isFinite(ordinal(due)) || due < start || due > state.settings.semesterEnd) {
      throw new Error('Choose a deadline within the remaining semester.');
    }
    for (const topic of topics) {
      if (!topic.title?.trim() || !Number.isSafeInteger(topic.minutes) || topic.minutes<=0) throw new Error('Give each topic a name and a whole number of study minutes.');
    }
    const days = planner.studyCapacity(state,due,now);
    let budget = 0;
    for (const d of days) { d.offset = budget; budget += d.minutes; }
    const total = topics.reduce((sum,t)=>sum+t.minutes,0);
    const links = associate(topics, (state.resources || []).filter(r=>subjectId && r.subjectId===subjectId), sourceResourceId);
    const groups = new Map(), firstWeek=planner.startOfWeek(start);
    let elapsed = 0, cursor = 0;

    function place(topic, date, amount, topicLinks, overflow) {
      const week = planner.startOfWeek(date), weekEnd = planner.addDays(week,6), deadline = weekEnd<due ? weekEnd : due;
      let group = groups.get(week);
      if (!group) {
        group = {week,weekNumber:1+Math.round((ordinal(week)-ordinal(firstWeek))/7),due:deadline,minutes:0,topics:[]};
        groups.set(week,group);
      }
      let slice = group.topics[group.topics.length-1];
      if (!slice || slice.topicIndex !== topic.index) {
        slice = {topicIndex:topic.index,title:topic.title,minutes:0,preferredDate:date,due:deadline,...topicLinks};
        group.topics.push(slice);
      }
      slice.minutes += amount;
      if (overflow) slice.unplacedMinutes = (slice.unplacedMinutes || 0) + amount;
      group.minutes += amount;
    }

    topics.forEach((raw,index) => {
      const topic = {...raw,index};
      // When a plan fits, distribute its spare capacity proportionally to the
      // preceding effort. If it doesn't, use every available minute in order.
      let offset = elapsed + Math.floor(Math.max(0,budget-total) * elapsed / total);
      let remaining = topic.minutes;
      while (cursor < days.length && days[cursor].offset + days[cursor].minutes <= offset) cursor++;
      while (remaining && cursor < days.length) {
        const d = days[cursor];
        const amount = Math.min(remaining,d.offset+d.minutes-offset);
        place(topic,d.date,amount,links[index],false);
        remaining -= amount; offset += amount;
        if (offset === d.offset+d.minutes) cursor++;
      }
      // Keep excess effort visible in the planner's existing capacity warning.
      if (remaining) place(topic,due,remaining,links[index],true);
      elapsed += topic.minutes;
    });
    const parts = new Map();
    for (const group of groups.values()) for (const t of group.topics) {
      if (!parts.has(t.topicIndex)) parts.set(t.topicIndex,[]);
      parts.get(t.topicIndex).push(t);
    }
    for (const chunks of parts.values()) chunks.forEach((t,index)=>{
      if (chunks.length>1) t.title += ' · Part '+(index+1)+' of '+chunks.length;
      delete t.topicIndex;
    });
    return {start,groups:[...groups.values()],minutes:total,availableMinutes:budget,unplacedMinutes:Math.max(0,total-budget)};
  };
});
