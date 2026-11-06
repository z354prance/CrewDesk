'use strict';
// Extra workflows stay inside a private scope; app scripts share only the established CD interface.
(() => {
const { S, ACT, FORM, api, modal, closeModal, esc, toast, $ } = window.CD;
let owner = null, previous = null, digestAt = Date.now(), update = false;
const fields = () => [...document.querySelectorAll('#nTitle,#nBody,#nDate,#dayNote')];
const draftKey = () => 'cd.recovery.' + S.me.id + '.' + location.hash + '.' + (typeof PL !== 'undefined' ? (document.querySelector('#dayNote')?.dataset.d || PL.cur?.id || PL.sel || '') : '');
function saveRecovery() { if (!S.me || !fields().length) return; try { localStorage.setItem(draftKey(), JSON.stringify({ values: fields().map((el) => ({ id: el.id, value: el.value })), base: typeof PL !== 'undefined' ? (document.querySelector('#dayNote') ? PL.data?.dayNotes?.find(n => n.date === document.querySelector('#dayNote').dataset.d)?.version : PL.cur?.version) : null })); } catch { toast('Couldn’t keep a recovery copy. Copy your note before leaving.'); } }
document.addEventListener('input', (e) => { if (['nTitle','nBody','nDate','dayNote'].includes(e.target.id)) saveRecovery(); });
ACT.recoverPersonal = () => {
  if (!S.me) return; let saved; try { saved = JSON.parse(localStorage.getItem(draftKey()) || 'null'); } catch {}
  if (!saved) return toast('No recovery copy for this page.');
  if (Array.isArray(saved.values) && saved.values.every(item => document.getElementById(item.id)?.value === item.value)) return toast('The recovery copy matches this note.');
  if (!Array.isArray(saved.values)) return toast('This recovery copy cannot be read.');
  if (typeof PL !== 'undefined' && saved.base != null) { const note = document.querySelector('#dayNote') ? PL.data?.dayNotes?.find(n => n.date === document.querySelector('#dayNote').dataset.d) : PL.cur; if (note) note.version = saved.base; }
  for (const item of saved.values) { const el = document.getElementById(item.id); if (el && ['nTitle','nBody','nDate','dayNote'].includes(item.id)) { el.value = item.value; el.dispatchEvent(new Event('input', { bubbles: true })); } }
  toast('Recovery copy restored. Review the note before leaving.');
};
ACT.catchUp = async () => {
  const id = S.me && S.me.id; if (!id) return;
  const safe = (url) => api('GET', url).catch(() => null);
  const [notes, messages, schedule, builds] = await Promise.all([safe('/api/notes-unread'),safe('/api/messages/unread'),safe('/api/schedules/notices'),safe('/api/builds/notices')]);
  if (!S.me || S.me.id !== id) return;
  const rows=[];
  if(notes)rows.push('<li><a href="#/team-notes" data-act="closeModal">Team notes</a>: '+(notes.team?.count||0)+' unread</li><li><a href="#/oneones" data-act="closeModal">1x1s</a>: '+(notes.oneone||0)+' unread</li>');
  if(messages?.on)rows.push('<li><a href="#/messages" data-act="closeModal">Messages</a>: '+(messages.unread||0)+' unread, '+(messages.mentions||0)+' mentions</li>');
  if(schedule)rows.push('<li><a href="#/schedule" data-act="closeModal">Schedule</a>: '+(schedule.notices?.length||0)+((schedule.notices?.length||0)===1?' notice':' notices')+'</li>');
  if(builds)rows.push('<li>Build handoffs: '+(builds.handed?.length||0)+'</li>');
  modal('<h2>Catch up</h2><p>Current unread activity you can access. Opening this summary does not mark anything read.</p><ul>'+rows.join('')+'</ul>'+(builds?.handed?.length?'<ul>'+builds.handed.map(h=>'<li><a href="#/builds/'+h.team+'/active/b/'+h.build+'" data-act="closeModal">'+esc(h.name)+'</a>'+ (h.reason?': '+esc(h.reason):'')+'</li>').join('')+'</ul>':'')+'<p class="sub">Disabled or unavailable areas are omitted. Check Home for assigned follow-ups.</p><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>');
};
ACT.activityPreferences = () => { const v = S.me.prefs?.activityAlerts || 'immediate'; modal('<h2>Activity alerts</h2><form data-form="activityPreferences"><label class="f">In-app activity alerts<select name="mode"><option value="immediate"'+(v==='immediate'?' selected':'')+'>As activity arrives</option><option value="digest"'+(v==='digest'?' selected':'')+'>Hourly summary while Crewdesk is open</option><option value="mentions"'+(v==='mentions'?' selected':'')+'>Mentions only</option></select></label><p>Mentions still alert you immediately. Calendar reminder and browser notification settings are separate.</p><div class="err"></div><button class="btn primary" type="submit">Save preferences</button></form>'); };
FORM.activityPreferences = async (v) => { S.me.prefs = (await api('PUT','/api/me/prefs',{activityAlerts:v.mode})).prefs; closeModal(); toast('Activity preferences saved.'); };
ACT.accessSummary = async () => { const r = await api('GET','/api/me/access-summary'); modal('<h2>Your team access</h2>' + (r.teams.length ? '<ul>'+r.teams.map((t)=>'<li><b>'+esc(t.name)+'</b>: '+t.sources.map(esc).join(', ')+(t.until?' · sharing ends '+esc(t.until):'')+'</li>').join('')+'</ul>':'<p>No team-data access. Admins manage accounts and storage.</p>')+'<p>Sharing does not grant 1x1 access. File and module permissions still apply separately.</p><div class="acts"><button class="btn" data-act="closeModal">Close</button></div>'); };
function dirty() { return (typeof CP !== 'undefined' && CP.dirty) || !!document.querySelector('[data-dirty]') || [...document.querySelectorAll('input:not([type=password]):not([type=hidden]),textarea')].some((el)=>el.value !== el.defaultValue) || [...document.querySelectorAll('[contenteditable=true]')].some((el)=>el.textContent.trim()); }
ACT.safeReload = () => { saveRecovery(); if (dirty()) return toast('Save or close your edits first, then open Home and reload.'); location.reload(); };
async function checkUpdate() { try { const r = await fetch('/index.html',{cache:'no-store'}); if (!r.ok) return; const text = await r.text(), next = text.match(/app\.js\?v=(\d+)/)?.[1], current = document.querySelector('script[src*="/app.js"]')?.getAttribute('src')?.match(/v=(\d+)/)?.[1]; if (next && current && next !== current) { update = true; $('#workflowTools')?.remove(); tools(); } } catch {} }
function tools() { if (!S.me || !$('#main') || $('#workflowTools')) return; const bar = document.createElement('div'); bar.id='workflowTools'; bar.className='row noprint'; bar.style.cssText='gap:12px;flex-wrap:wrap;padding:10px 24px'; bar.innerHTML='<span class="muted">Your time zone: '+esc(S.me.prefs?.tz || S.me.prefs?.devTz || S.me.homeTz)+'</span><button class="linkbtn" data-act="catchUp">Catch up</button><button class="linkbtn" data-act="activityPreferences">Activity alerts</button><button class="linkbtn" data-act="accessSummary">Your access</button>'+(true?'<button class="linkbtn" data-act="recoverPersonal">Recover note</button>':'')+(update?'<button class="btn" data-act="safeReload">New version available · Reload safely</button>':''); $('#main').prepend(bar); }
async function poll() { if (!S.me || S.me.role==='admin' || document.visibilityState==='hidden') return; const id=S.me.id; if(owner!==id){owner=id;previous=null;digestAt=Date.now();} const r=await api('GET','/api/messages/unread').catch(()=>null); if(!r||!S.me||S.me.id!==id)return; const p=S.me.prefs?.activityAlerts||'immediate'; if(previous && ((r.mentions||0)>(previous.mentions||0) || (p==='immediate'&&(r.unread||0)>(previous.unread||0))))toast('New activity in Messages. Open Catch up to review.'); else if(p==='digest'&&Date.now()-digestAt>=3600000){digestAt=Date.now();if(r.unread)toast(r.unread+' unread messages. Open Catch up to review.');} previous=r; }
new MutationObserver(tools).observe(document.getElementById('app'),{childList:true,subtree:true});
setInterval(poll,60000);setInterval(checkUpdate,300000); tools();checkUpdate();
})();
