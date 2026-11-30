'use strict';
// Team tasks on the Today board: one-off jobs for the team that the team's own manager gives someone on it, with a due date.
// The person sees "My tasks" and marks them done; the manager sees "Team tasks" (everyone's open ones), gives, changes and
// removes them; the department's director sees the same card read-only. Loaded when first needed (needJs('tasks')); the
// server (server/tasks.js) decides who sees and does what.
(() => {
const { ACT, FORM, $, modal, closeModal, toast, api, esc, av, helpLink } = window.CD;
const K = { mine: null, team: null, teamId: null };
const todayKey = () => iso(todayD());
// "Due today", "Due tomorrow", "Due Fri, Dec 4"; late: "Late · was due Fri, Dec 4"
function dueText(k) {
  if (k.done) return 'Done ' + (iso(zd(k.done)) === todayKey() ? timeOf(zd(k.done)) : nice(zd(k.done)));
  const t = todayKey(), tm = iso(addDays(todayD(), 1)), when = k.due === t ? 'today' : k.due === tm ? 'tomorrow' : nice(parse(k.due));
  return k.due < t ? 'Late · was due ' + when : 'Due ' + when;
}
const late = (k) => !k.done && k.due < todayKey();
const soon = (k) => !k.done && !late(k) && k.due <= iso(addDays(todayD(), 1));
function row(k, opts) {
  const acts = !opts.act ? '' : k.done ? '<button class="linkbtn" data-act="tkDone" data-id="' + k.id + '" data-undo="1">Undo</button>'
    : (opts.edit ? '<button class="ibtn" data-act="tkEdit" data-id="' + k.id + '" aria-label="Change">' + ic('pencil') + '</button>' : '') + '<button class="btn sm" data-act="tkDone" data-id="' + k.id + '">Done</button>';
  return '<div class="cmrow' + (k.done ? ' isdone' : '') + '"><span class="k" aria-hidden="true">' + ic('list') + '</span><span><b>' + esc(k.title) + '</b>' +
    (opts.who ? '<span class="cmfrom">' + (k.gone ? 'was for ' : 'for ') + esc(k.user.name) + (k.gone ? ' (no longer on the team)' : '') + '</span>' : k.from ? '<span class="cmfrom">from ' + esc(k.from) + '</span>' : '') +
    (k.note ? '<span class="n tknote">' + esc(k.note) + '</span>' : '') + '</span>' +
    '<span class="cmdue' + (k.done ? '' : late(k) ? ' late' : soon(k) ? ' soon' : '') + '">' + esc(dueText(k)) + '</span><span class="cmacts">' + acts + '</span></div>';
}
const doneLine = (list, opts) => (list.length ? '<details class="cmdone"><summary>' + ic('checkc') + ' ' + list.length + ' done in the last 30 days</summary><div class="cmlist">' + list.map((k) => row(k, opts)).join('') + '</div></details>' : '');

// lead: a manager or director on their Today board, for the team shown
async function paint(teamId, lead) {
  const host = $('#tkHost'); if (!host) return;
  const N = window.CD.S.nav.tasks || { teams: [], self: false }, mine = N.self && !lead, see = lead && N.teams.some((t) => t.id === +teamId);
  const [m, team] = await Promise.all([mine ? api('GET', '/api/tasks/mine').catch(() => null) : null, see ? api('GET', '/api/teams/' + teamId + '/tasks').catch(() => null) : null]);
  if (!$('#tkHost')) return;
  Object.assign(K, { mine: m, team, teamId: +teamId });
  let html = '';
  if (team) {
    const lateN = team.open.filter(late).length;
    html += '<section class="card pad cmcard"><div class="between"><div><h2>Team tasks' + helpLink('tasks') + '</h2><p class="sub">' + (team.canEdit ? 'One-off jobs for the team. Each shows on that person’s Today board until they mark it done.' : 'One-off jobs the team’s manager gave. Read-only for directors.') + '</p></div>' +
      '<span class="row" style="gap:12px;align-items:center"><span class="muted" style="font-size:13px">' + team.open.length + ' open' + (lateN ? ' · ' + lateN + ' late' : '') + '</span>' + (team.canEdit && team.agents.length ? '<button class="btn sm primary" data-act="tkAdd">' + ic('plus') + ' Give a task</button>' : '') + '</span></div>' +
      (team.open.length ? '<div class="cmlist">' + team.open.map((k) => row(k, { who: true, act: team.canEdit, edit: true })).join('') + '</div>'
        : emptyBlock('list', team.canEdit ? (team.agents.length ? 'No open tasks. Give someone a one-off job for the team.' : 'There are no agents on this team yet.') : 'No open tasks.')) +
      doneLine(team.done, { who: true, act: team.canEdit }) + '</section>';
  }
  if (m && m.on) {
    html += '<section class="card pad cmcard"><div class="between"><div><h2>My tasks' + helpLink('tasks') + '</h2><p class="sub">One-off jobs your manager gave you. Mark each one done when it’s finished.</p></div></div>' +
      (m.open.length ? '<div class="cmlist">' + m.open.map((k) => row(k, { act: true })).join('') + '</div>' : '<p class="empty">Nothing open right now.</p>') + doneLine(m.done, { act: true }) + '</section>';
  }
  host.innerHTML = html;
}
const repaint = () => ($('#tkHost') ? paint(K.teamId, !!K.team) : null);
const find = (id) => [...((K.team && K.team.open) || []), ...((K.team && K.team.done) || [])].find((k) => k.id === +id);

function form(k) {
  const agents = (K.team && K.team.agents) || [];
  modal('<h2>' + (k ? 'Change the task' : 'Give a task') + '</h2><p class="sub">A one-off job for the team. It shows on their Today board until they mark it done.</p>' +
    '<form data-form="tkSave"><input type="hidden" name="id" value="' + (k ? k.id : '') + '">' +
    '<label class="f">For<select name="userId" required>' + (k && k.gone ? '<option value="">Choose someone…</option>' : '') + agents.map((a) => '<option value="' + a.id + '"' + (k && k.user.id === a.id ? ' selected' : '') + '>' + esc(a.name) + '</option>').join('') + '</select></label>' +
    '<label class="f">Task<input name="title" maxlength="120" required value="' + esc(k ? k.title : '') + '" placeholder="Update the returns how-to" autocomplete="off"></label>' +
    '<label class="f">Due<input type="date" name="due" required value="' + (k ? k.due : iso(addDays(todayD(), 3))) + '"></label>' +
    '<label class="f">Note (optional)<textarea name="note" maxlength="1000" rows="3" placeholder="Anything they need to know">' + esc(k ? k.note : '') + '</textarea></label>' +
    '<p class="err" role="alert"></p><div class="acts">' + (k ? '<button type="button" class="btn danger" data-act="tkDel" data-id="' + k.id + '" style="margin-right:auto">Remove</button>' : '') +
    '<button type="button" class="btn" data-act="closeModal">Cancel</button><button class="btn primary">' + (k ? 'Save' : 'Give the task') + '</button></div></form>');
}
ACT.tkAdd = () => form(null);
ACT.tkEdit = (b) => { const k = find(b.dataset.id); if (k) form(k); };
FORM.tkSave = async (d) => {
  const body = { userId: +d.userId, title: d.title, due: d.due, note: d.note };
  if (d.id) await api('PATCH', '/api/tasks/' + d.id, body); else await api('POST', '/api/teams/' + K.teamId + '/tasks', body);
  closeModal(); toast(d.id ? 'Saved.' : 'Task given.'); repaint();
};
ACT.tkDone = async (b) => {
  const id = +b.dataset.id, undo = !!b.dataset.undo;
  await api('POST', '/api/tasks/' + id + '/done', undo ? { done: false } : {}); repaint();
  if (!undo) toast('Done.', { label: 'Undo', fn: async () => { await api('POST', '/api/tasks/' + id + '/done', { done: false }); repaint(); } });
};
ACT.tkDel = async (b) => {
  const id = +b.dataset.id; await api('DELETE', '/api/tasks/' + id); closeModal(); repaint();
  toast('Removed.', { label: 'Undo', fn: async () => { await api('POST', '/api/tasks/' + id + '/restore'); repaint(); } });
};
window.CDTASKS = { paint };
})();
