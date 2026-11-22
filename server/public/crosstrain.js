'use strict';
// Crosstrain Matrix: who is trained on what, for a department's director and the managers who own a team in it (never agents
// or admins). One list of skills per department; each agent is blank, In training, Trained or Can train others on each.
// Loaded when first needed (needJs('crosstrain')). The server (server/crosstrain.js) decides who sees and sets what.
(() => {
const { ACT, CHANGE, FORM, $, modal, closeModal, toast, api, esc, shell, helpLink, av } = window.CD;
const XT = { d: null, dept: null };
const LEVEL = { 1: ['In training', 'l1'], 2: ['Trained', 'l2'], 3: ['Can train others', 'l3'] };
const dept = () => XT.d.depts.find((x) => x.id === XT.dept) || XT.d.depts[0];
const skill = (id) => dept().skills.find((s) => s.id === +id);
// it opens from Team overview (directors: Teams overview), so that stays lit in the sidebar and there's a way back
const toHome = !isMgr() && !shMod('attendance');   // a shadow without Team overview comes in from their Shadow tasks card on Home
const BACK = '<a href="' + (toHome ? '#/home' : '#/attendance') + '" style="font-size:13px;text-decoration:none" class="noprint">← ' + (toHome ? 'Home' : isDir() ? 'Teams overview' : 'Team overview') + '</a>';
const since = (lv) => (lv ? LEVEL[lv.level][0] + ' since ' + nice(zd(lv.at)) + (lv.shadow ? ' (set by a shadow)' : '') + (lv.plan ? (lv.plan.trainer ? ', trained by ' + lv.plan.trainer : '') + (lv.plan.due ? ', target ' + nice(parse(lv.plan.due)) + (lv.plan.overdue ? ' (past it)' : '') : '') : '') : 'Not trained');
const parse = window.CD.parse;
// a training plan under an In training box (leads only): who trains them and by when; past its date it's marked
const planBtn = (lv, s, p) => (lv && lv.level === 1 && !dept().shadow ? '<button class="xtplan' + (lv.plan && lv.plan.overdue ? ' late' : '') + '" data-act="xtPlan" data-skill="' + s.id + '" data-person="' + p.id + '">' + (lv.plan ? esc([lv.plan.trainer ? lv.plan.trainer.split(' ')[0] : '', lv.plan.due ? 'by ' + nice(parse(lv.plan.due)) : ''].filter(Boolean).join(' · ')) : '+ Plan') + '</button>' : '');

async function view(deptId) {
  try { XT.d = await api('GET', '/api/crosstrain'); } catch (e) { return shell(toHome ? 'home' : 'attendance', BACK + '<header><h1>Crosstrain Matrix</h1></header><div class="card pad emptyc"><p class="sub">' + esc(e.message) + '</p></div>'); }
  const head = '<h1>Crosstrain Matrix' + helpLink('crosstrain') + '</h1>';
  if (!XT.d.depts.length) return shell(toHome ? 'home' : 'attendance', BACK + '<header>' + head + '</header><div class="card pad">' + emptyBlock('grid', isMgr() ? 'The Crosstrain Matrix is for a department’s director and managers. Your team isn’t in a department yet.' : 'The Crosstrain Matrix is for a department’s director and managers.') + '</div>');
  XT.dept = (XT.d.depts.find((x) => x.id === +deptId) || XT.d.depts.find((x) => x.id === +lsGet('at.xtDept', '')) || XT.d.depts[0]).id;
  lsSet('at.xtDept', String(XT.dept));
  paint();
}
function paint() {
  const D = dept(), many = XT.d.depts.length > 1;
  const pick = many ? '<select data-change="xtDept" aria-label="Department" style="height:34px">' + XT.d.depts.map((x) => '<option value="' + x.id + '"' + (x.id === D.id ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select>' : '';
  const actions = '<span class="row" style="gap:8px;align-items:center">' + pick + (D.canSkills ? '<button class="btn primary" data-act="xtAdd">' + ic('plus') + ' Add a skill</button>' : '') + '</span>';
  const legend = '<p class="sub xtlegend">' + [1, 2, 3].map((n) => '<span class="xtchip ' + LEVEL[n][1] + '">' + LEVEL[n][0] + '</span>').join('') + '<span>Point at a box to see since when. A dotted box was set by a manager’s shadow. <b>Every day</b> skills are checked on the schedule.</span></p>';
  const people = D.teams.reduce((n, t) => n + t.people.length, 0);
  let body;
  if (!D.skills.length) body = '<div class="card pad">' + emptyBlock('grid', D.canSkills ? 'No skills yet. Add the queues, channels or products your people get trained on, then mark who’s trained on each.' : 'No skills yet. Your manager adds them.') + '</div>';
  else if (!people) body = '<div class="card pad">' + emptyBlock('users', 'No agents on ' + esc(D.name) + '’s teams yet.') + '</div>';
  else { const late = D.teams.flatMap((t) => t.people.flatMap((p) => D.skills.filter((s) => p.levels[s.id] && p.levels[s.id].plan && p.levels[s.id].plan.overdue).map((s) => esc(p.name.split(' ')[0]) + ' on ' + esc(s.name))));
    body = (late.length ? '<div class="banner warn">' + ic('alert') + ' ' + late.length + ' training plan' + (late.length === 1 ? ' is' : 's are') + ' past the target date: ' + late.slice(0, 6).join(', ') + (late.length > 6 ? ' and ' + (late.length - 6) + ' more' : '') + '.</div>' : '') + D.teams.filter((t) => t.people.length).map((t) => teamCard(D, t)).join('') + legend; }
  const back = D.retired && D.retired.length ? '<p class="sub" style="font-size:13px">Retired: ' + D.retired.map((s) => esc(s.name) + ' <button class="linkbtn" data-act="xtBack" data-id="' + s.id + '">Bring back</button>').join(' · ') + '</p>' : '';
  shell(toHome ? 'home' : 'attendance', BACK + '<header class="between"><div>' + '<h1>Crosstrain Matrix' + helpLink('crosstrain') + '</h1><p class="sub">' + (D.shadow ? 'Who’s trained on what on your team. You see this as your manager’s shadow.' : 'Who’s trained on what in <b>' + esc(D.name) + '</b>. Only the director and the department’s managers see this.') + '</p></div>' + actions + '</header>' + body + back);
}
function teamCard(D, t) {
  const cell = (p, s) => { const lv = p.levels[s.id], cls = lv ? LEVEL[lv.level][1] : 'l0';
    return '<td class="xtcell ' + cls + (lv && lv.shadow ? ' bysh' : '') + '" title="' + esc(p.name + ', ' + s.name + ': ' + since(lv)) + '">' + (t.canSet && !p.own
      ? '<select data-change="xtLevel" data-skill="' + s.id + '" data-person="' + p.id + '" aria-label="' + esc(p.name + ', ' + s.name) + '"><option value="0">–</option>' + [1, 2, 3].map((n) => '<option value="' + n + '"' + (lv && lv.level === n ? ' selected' : '') + '>' + LEVEL[n][0] + '</option>').join('') + '</select>'
      : '<span>' + (lv ? LEVEL[lv.level][0] : '–') + '</span>') + (t.canSet && !p.own ? planBtn(lv, s, p) : lv && lv.plan ? '<small class="xtplan ro' + (lv.plan.overdue ? ' late' : '') + '">' + esc(lv.plan.due ? 'by ' + nice(parse(lv.plan.due)) : lv.plan.trainer || '') + '</small>' : '') + '</td>'; };
  const count = (s) => t.people.filter((p) => p.levels[s.id] && p.levels[s.id].level >= 2).length;
  return '<section class="card xtcard"><div class="cardhead"><h2>' + esc(t.name) + '</h2><span class="muted" style="font-size:12px">' + (t.canSet ? t.people.length + (t.people.length === 1 ? ' agent' : ' agents') + (D.shadow ? ' · your own row is your manager’s to set' : '') : 'Set by their manager · read-only') + '</span></div>' +
    '<div class="scroll"><table class="xtgrid"><thead><tr><th>Agent</th>' + D.skills.map((s) => '<th>' + (D.canSkills ? '<button class="linkbtn xtskill" data-act="xtSkill" data-id="' + s.id + '" title="Rename, reorder or retire">' + esc(s.name) + '</button>' : '<span class="xtskill">' + esc(s.name) + '</span>') + (s.cover ? '<span class="sctag warn" title="The schedule flags a day with nobody trained on this">Every day</span>' : '') + '</th>').join('') + '</tr></thead><tbody>' +
    t.people.map((p) => '<tr><th scope="row"><span class="scname">' + av(p.name, 'sm') + '<span>' + esc(p.name) + '</span></span></th>' + D.skills.map((s) => cell(p, s)).join('') + '</tr>').join('') +
    '</tbody><tfoot><tr><th scope="row">Trained</th>' + D.skills.map((s) => { const n = count(s); return '<td class="' + (n ? '' : 'xtnone') + '">' + n + ' of ' + t.people.length + '</td>'; }).join('') + '</tr></tfoot></table></div></section>';
}
ACT.xtPlan = async (b) => {
  const sid = +b.dataset.skill, pid = +b.dataset.person, D = dept(), p = D.teams.flatMap((t) => t.people).find((x) => x.id === pid), lv = p && p.levels[sid], s = skill(sid); if (!lv) return;
  let ppl = []; try { ppl = (await api('GET', '/api/crosstrain/' + D.id + '/people')).people.filter((x) => x.id !== pid); } catch (e) { return toast(e.message); }
  const can = new Set(D.teams.flatMap((t) => t.people).filter((x) => x.levels[sid] && x.levels[sid].level === 3).map((x) => x.id));
  modal('<h2>Training plan</h2><p class="sub">' + esc(p.name) + ' on ' + esc(s.name) + '. Only the department’s leads see this.</p><form data-form="xtPlanSave" class="cdform" data-skill="' + sid + '" data-person="' + pid + '">' +
    '<label class="f">Trained by<select name="trainer"><option value="">Nobody set</option>' + ppl.map((x) => '<option value="' + x.id + '"' + (lv.plan && lv.plan.trainerId === x.id ? ' selected' : '') + '>' + esc(x.name) + (can.has(x.id) ? ' (can train others)' : '') + '</option>').join('') + '</select></label>' +
    '<label class="f">Target date<input type="date" name="due" value="' + esc(lv.plan && lv.plan.due || '') + '"></label><div class="err"></div><div class="row end">' + (lv.plan ? '<button type="button" class="btn" data-act="xtPlanClear" data-skill="' + sid + '" data-person="' + pid + '" style="margin-right:auto">Remove plan</button>' : '') + '<button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">Save</button></div></form>');
};
async function planPut(sid, pid, body) {
  const p = dept().teams.flatMap((t) => t.people).find((x) => x.id === pid), before = p.levels[sid] && p.levels[sid].plan;
  const r = await api('PUT', '/api/crosstrain/skills/' + sid + '/people/' + pid + '/plan', body); p.levels[sid] = r.level; closeModal(); paint();
  toast(body.trainer || body.due ? 'Training plan saved.' : 'Training plan removed.', { label: 'Undo', fn: async () => { const b = await api('PUT', '/api/crosstrain/skills/' + sid + '/people/' + pid + '/plan', { trainer: before ? before.trainerId : null, due: before ? before.due : null }); p.levels[sid] = b.level; paint(); } });
}
FORM.xtPlanSave = (d, f) => planPut(+f.dataset.skill, +f.dataset.person, { trainer: d.trainer ? +d.trainer : null, due: d.due || null });
ACT.xtPlanClear = (b) => planPut(+b.dataset.skill, +b.dataset.person, { trainer: null, due: null });
const setDept = (d) => { const i = XT.d.depts.findIndex((x) => x.id === d.id); if (i >= 0) XT.d.depts[i] = d; paint(); };

CHANGE.xtDept = (el) => { location.hash = '#/crosstrain/' + el.value; };
// one person's level on one skill; Undo puts back what was there, with its date
CHANGE.xtLevel = async (el) => {
  const sid = +el.dataset.skill, pid = +el.dataset.person, D = dept(), t = D.teams.find((x) => x.people.some((p) => p.id === pid)), p = t.people.find((x) => x.id === pid), before = p.levels[sid] || null;
  const put = async (level, at) => { const r = await api('PUT', '/api/crosstrain/skills/' + sid + '/people/' + pid, { level, at }); if (r.level) p.levels[sid] = r.level; else delete p.levels[sid]; paint(); };   // a level a shadow sets comes back marked
  try { await put(+el.value); } catch (e) { toast(e.message); return paint(); }
  const s = skill(sid), now = p.levels[sid];
  toast(p.name + ': ' + (s ? s.name : 'that skill') + ' is ' + (now ? LEVEL[now.level][0].toLowerCase() : 'cleared') + '.', { label: 'Undo', fn: async () => { try { await put(before ? before.level : 0, before ? before.at : undefined); } catch (e) { toast(e.message); } } });
};

// ---------- the department's skills ----------
function skillForm(s) {
  const D = dept(), i = s ? D.skills.findIndex((x) => x.id === s.id) : -1;
  modal('<h2>' + (s ? 'Edit ' + esc(s.name) : 'Add a skill') + '</h2><form data-form="xtSkill" class="cdform"' + (s ? ' data-id="' + s.id + '"' : '') + '>' +
    '<label class="f"><span>Name</span><input name="name" maxlength="40" required placeholder="Billing" value="' + esc(s ? s.name : '') + '"></label>' +
    '<label class="lookcb" style="margin:4px 0 8px"><input type="checkbox" name="cover"' + (s && s.cover ? ' checked' : '') + '><span><b>Needs someone trained every day</b><small class="muted" style="display:block">The schedule flags a day when a team that covers this has people scheduled, but nobody Trained on it.</small></span></label>' +
    (s ? '<p class="sub" style="font-size:13px">Order: <button type="button" class="btn sm" data-act="xtMove" data-id="' + s.id + '" data-d="-1"' + (i <= 0 ? ' disabled' : '') + '>' + ic('arrowup') + ' Earlier</button> <button type="button" class="btn sm" data-act="xtMove" data-id="' + s.id + '" data-d="1"' + (i >= D.skills.length - 1 ? ' disabled' : '') + '>' + ic('arrowdown') + ' Later</button></p>' : '') +
    '<div class="err"></div><div class="row end">' + (s ? '<button type="button" class="btn danger" data-act="xtRetire" data-id="' + s.id + '" style="margin-right:auto">Retire</button>' : '') + '<button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">' + (s ? 'Save' : 'Add skill') + '</button></div></form>');
}
ACT.xtAdd = () => skillForm(null);
ACT.xtSkill = (b) => { const s = skill(b.dataset.id); if (s) skillForm(s); };
FORM.xtSkill = async (d, f) => {
  const body = { name: d.name, cover: !!f.elements.cover.checked };
  const r = f.dataset.id ? await api('PATCH', '/api/crosstrain/skills/' + f.dataset.id, body) : await api('POST', '/api/crosstrain/' + dept().id + '/skills', body);
  closeModal(); setDept(r.dept); toast(f.dataset.id ? 'Saved.' : 'Skill added.');
};
ACT.xtMove = async (b) => {
  const D = dept(), ids = D.skills.map((s) => s.id), i = ids.indexOf(+b.dataset.id), j = i + +b.dataset.d; if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  try { const r = await api('POST', '/api/crosstrain/' + D.id + '/order', { ids }); setDept(r.dept); skillForm(skill(b.dataset.id)); } catch (e) { toast(e.message); }
};
// retiring keeps who was trained on it, so Undo (or Bring back) restores everything
ACT.xtRetire = async (b) => {
  const id = +b.dataset.id, s = skill(id);
  try { const r = await api('PATCH', '/api/crosstrain/skills/' + id, { retired: true }); closeModal(); setDept(r.dept); } catch (e) { return toast(e.message); }
  toast((s ? s.name : 'The skill') + ' retired.', { label: 'Undo', fn: () => ACT.xtBack({ dataset: { id } }) });
};
ACT.xtBack = async (b) => { try { const r = await api('PATCH', '/api/crosstrain/skills/' + b.dataset.id, { retired: false }); setDept(r.dept); toast('It’s back, with who was trained on it.'); } catch (e) { toast(e.message); } };

window.CDXT = { view };
})();
