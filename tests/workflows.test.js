'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {startServer,seed,Client}=require('./helpers');
test('activity preferences, access summaries and coverage settings remain scoped',async(t)=>{
 const s=await startServer();t.after(()=>s.stop());const W=await seed(s.url);
 assert.equal((await W.lani.put('/api/me/prefs',{activityAlerts:'digest'})).status,200);
 assert.equal((await new Client(s.url).login('lani',W.PW)).cookie.length>0,true);
 assert.equal((await W.lani.get('/api/me')).json.user.prefs.activityAlerts,'digest');
 assert.equal((await W.jake.get('/api/me')).json.user.prefs.activityAlerts,'immediate');
 assert.equal((await W.lani.put('/api/me/prefs',{activityAlerts:'bad'})).status,400);
 assert.deepEqual((await W.admin.get('/api/me/access-summary')).json.teams,[]);
 const access=(await W.tay.get('/api/me/access-summary')).json.teams;assert.ok(access.some(x=>x.sources.includes('Team manager')));assert.ok(!access.some(x=>x.id===W.teams.B));
 await W.tay.put('/api/teams/'+W.teams.A+'/modules',{schedules:true});const base='/api/teams/'+W.teams.A+'/schedule';
 assert.equal((await W.tay.get(base+'/coverage-settings')).json.minimum,0);
 for(const c of [W.admin,W.lani,W.max,W.dina])assert.equal((await c.put(base+'/coverage-settings',{minimum:2,start:480,end:1020})).status,403);
 const preview=(await W.tay.get(base+'/preview')).json;assert.equal(preview.coverageWarnings.length,0);
 assert.equal((await W.tay.put(base+'/coverage-settings',{minimum:2,start:480,end:540})).status,200);
 const next=(await W.tay.get(base+'/preview')).json;assert.equal(next.coverageWarnings.length,10);assert.notEqual(next.token,preview.token);
 assert.equal((await W.tay.put(base+'/coverage-settings',{minimum:-1,start:480,end:540})).status,400);
});
test('personal note revisions reject stale saves without overwriting content',async(t)=>{
 const s=await startServer();t.after(()=>s.stop());const W=await seed(s.url);
 const note=(await W.lani.post('/api/notes',{title:'Initial',body:'original'})).json.note;
 assert.equal((await W.lani.patch('/api/notes/'+note.id,{body:'first edit',version:note.version})).status,200);
 assert.equal((await W.lani.patch('/api/notes/'+note.id,{body:'stale edit',version:note.version})).status,409);
 assert.equal((await W.jake.patch('/api/notes/'+note.id,{body:'not mine',version:note.version})).status,403);
 assert.equal((await W.lani.get('/api/notes')).json.notes.find(n=>n.id===note.id).body,'first edit');
});
