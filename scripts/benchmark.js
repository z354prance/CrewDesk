'use strict';
// Isolated synthetic benchmark. Never opens a live CrewDesk database.
const {startServer,seed}=require('../tests/helpers');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path');
(async()=>{const s=await startServer();try{const W=await seed(s.url),db=new DatabaseSync(path.join(s.dir,'crewdesk.db'));
 db.exec('BEGIN');const person=db.prepare('INSERT INTO people(team_id,name,settings,created_at) VALUES(?,?,?,?)'),entry=db.prepare("INSERT INTO entries(person_id,date,hours,cat,type,note,created_at) VALUES(?,'2026-10-01',1,'absent','Other','',?)");
 for(let i=0;i<1000;i++){const id=person.run(W.teams.A,'Benchmark '+i,'{}',Date.now()).lastInsertRowid;for(let j=0;j<20;j++)entry.run(id,Date.now());}db.exec('COMMIT');db.close();
 const report={people:1000,attendanceEntries:20000,measurements:{}};
 for(const [name,url] of Object.entries({entry:'/',team:'/api/teams/'+W.teams.A,search:'/api/search?q=Benchmark',home:'/api/home-extra'})){const times=[];for(let i=0;i<10;i++){const start=performance.now();const r=await W.tay.get(url);if(r.status!==200)throw Error(name+': '+r.status);times.push(performance.now()-start);}times.sort((a,b)=>a-b);report.measurements[name]={medianMs:+times[5].toFixed(2),p95Ms:+times[9].toFixed(2)};}
 const start=performance.now();const backup=await fetch(s.url+'/api/admin/backup',{headers:{Cookie:W.admin.cookie}});if(!backup.ok)throw Error('backup');await backup.arrayBuffer();report.measurements.backup={totalMs:+(performance.now()-start).toFixed(2)};
 const output=process.argv[2];if(output)fs.writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await s.stop();}})().catch(e=>{console.error(e);process.exitCode=1;});
