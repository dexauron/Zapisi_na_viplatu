// Ограничение ожидания не отменяет уже отправленную финансовую команду.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(){
 const context=vm.createContext({crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,Buffer,Event,AbortController,DOMException,setTimeout,clearTimeout,console});
 vm.runInContext('window=globalThis;navigator={onLine:true};dispatchEvent=()=>{};',context);
 for(const name of ['protocol.js','client.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/github',name),'utf8'),context);
 vm.runInContext(`
 const values=new Map();localStorage={get length(){return values.size},key:i=>[...values.keys()][i],getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const P=SverkaGitProtocol,current={profile:{id:'33333333-3333-4333-8333-333333333333',epoch:1,readKey:Buffer.alloc(32,7).toString('base64')},identity:{user:{id:'11111111-1111-4111-8111-111111111111'}},bootstrap:{me:{role:'admin'}}};
 let prepared=0,sent=0,ensured=0,read=0,release,entered;
 const held=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 const c=Object.assign(Object.create(SverkaGitClient.Client.prototype),{store:'deadline_fixture',generation:0,config:{},transport:{token:'fixture'},activeWork:new Map(),completed:new Map(),waits:new Map(),checking:false,
  session:{current,require:()=>current,info:()=>({user:current.identity.user})},ensure:async()=>{ensured++;return current;},
  read:async()=>{read++;return {fresh:true};},recordOperation:async()=>true,status:()=>{},
  provider:{prepare:async()=>{prepared++;return {id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'};},dispatch:async()=>{sent++;entered();await held;}},
  wait:async()=>({id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',status:'paid'})});
 const operation={type:'rpc',name:'set_payout_paid',args:{p_id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',p_paid:true,p_expected_updated_at:'2026-11-20T07:00:00.000001Z'}};
 `,context);return source=>vm.runInContext(source,context);
}
test('Заранее отменённая запись не восстанавливает вход и не создаёт команду',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{const ctl=new AbortController();ctl.abort();let aborted=false;const task=c.run(operation,{signal:ctl.signal}).catch(e=>{aborted=e.name==='AbortError';});await new Promise(r=>setTimeout(r,20));const safe=aborted&&ensured===0&&prepared===0&&sent===0;release();await task;return safe;})()`),true);
});
test('Отмена во время восстановления входа прекращает ожидание и не отправляет позднюю команду',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{c.ensure=async()=>{entered();await held;return current;};const ctl=new AbortController();let aborted=false;const task=c.run(operation,{signal:ctl.signal}).catch(e=>{aborted=e.name==='AbortError';});await started;ctl.abort();await new Promise(r=>setTimeout(r,20));const freed=aborted;release();await task;await new Promise(r=>setTimeout(r,0));return freed&&prepared===0&&sent===0;})()`),true);
});
test('Ожидание отправленной выдачи прекращается, исходная команда и UUID сохраняются, повтор не создаёт вторую выдачу',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  const ctl=new AbortController();let aborted=false;const first=c.run(operation,{signal:ctl.signal}).catch(e=>{aborted=e.name==='AbortError';});await started;ctl.abort();await new Promise(r=>setTimeout(r,20));
  const hash=await P.hash(operation),key='sverka-github-request:deadline_fixture:'+current.profile.id+':'+hash;
  const pending=await P.openKey(JSON.parse(values.get(key)),current.profile.readKey,{format:'sverka-request-v1',store:'deadline_fixture',actor:current.profile.id,key:hash});
  const retained=aborted&&pending.final==='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'&&prepared===1&&sent===1;
  const retry=c.run(operation);release();await first;const result=await retry;
  const saved=await P.openKey(JSON.parse(values.get(key)),current.profile.readKey,{format:'sverka-request-v1',store:'deadline_fixture',actor:current.profile.id,key:hash});
  return retained&&result.status==='paid'&&saved.status==='confirmed'&&prepared===1&&sent===1;
 })()`),true);
});
test('Долгое чтение освобождает интерфейс при отмене и спокойно завершает свою фоновую работу',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{c.read=async()=>{entered();await held;return {fresh:true};};const ctl=new AbortController();let aborted=false;const task=c.run({type:'rpc',name:'app_bootstrap',args:{}},{signal:ctl.signal}).catch(e=>{aborted=e.name==='AbortError';});await started;ctl.abort();await new Promise(r=>setTimeout(r,20));const freed=aborted;release();await task;return freed&&prepared===0&&sent===0;})()`),true);
});
