'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../server/public/workflows.js'),'utf8');
test('safe reload refuses unsaved work and reloads a clean page',()=>{
 let reloads=0,message='';const CP={dirty:true};const ctx=vm.createContext({CP,document:{querySelector:()=>null,querySelectorAll:()=>[]},ACT:{},saveRecovery(){},toast:m=>{message=m;},location:{reload(){reloads++;}}});
 vm.runInContext(source.slice(source.indexOf('function dirty()'),source.indexOf('async function checkUpdate()')),ctx);
 ctx.ACT.safeReload();assert.equal(reloads,0);assert.match(message,/Save or close/);CP.dirty=false;ctx.ACT.safeReload();assert.equal(reloads,1);
});
test('update detection compares loaded assets and only offers a reload',async()=>{
 let rendered=0,removed=0,reloads=0;const ctx=vm.createContext({update:false,fetch:async()=>new Response('<script src="/app.js?v=2"></script>'),document:{querySelector:()=>({getAttribute:()=>'/app.js?v=1'})},$:()=>({remove(){removed++;}}),tools(){rendered++;},location:{reload(){reloads++;}}});
 vm.runInContext(source.slice(source.indexOf('async function checkUpdate()'),source.indexOf('function tools()')),ctx);await ctx.checkUpdate();assert.equal(ctx.update,true);assert.equal(rendered,1);assert.equal(removed,1);assert.equal(reloads,0);
});
test('personal recovery keeps the original revision and is isolated by account and note',()=>{
 const values=new Map(),fields=[{id:'nTitle',value:'Draft title',dispatchEvent(){}},{id:'nBody',value:'Draft body',dispatchEvent(){}}];
 const S={me:{id:1}},PL={cur:{id:4,version:3}},ACT={};let message='';
 const ctx=vm.createContext({S,PL,ACT,location:{hash:'#/notes'},document:{querySelectorAll:()=>fields,querySelector:()=>null,getElementById:id=>fields.find(e=>e.id===id),addEventListener(){}},localStorage:{setItem:(k,v)=>values.set(k,v),getItem:k=>values.get(k)},toast:m=>{message=m;},Event});
 vm.runInContext(source.slice(source.indexOf('const fields ='),source.indexOf('ACT.catchUp =')),ctx);ctx.saveRecovery();fields[1].value='Newer server text';PL.cur.version=4;ACT.recoverPersonal();assert.equal(fields[1].value,'Draft body');assert.equal(PL.cur.version,3);
 S.me.id=2;ACT.recoverPersonal();assert.match(message,/No recovery/);S.me.id=1;PL.cur.id=5;ACT.recoverPersonal();assert.match(message,/No recovery/);
});
