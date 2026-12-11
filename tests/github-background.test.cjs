// Обычная запись не ждёт сеть, но сначала надёжно сохраняет подписанное намерение.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(){
 const context=vm.createContext({crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,Buffer,Event,setTimeout,clearTimeout,console});
 vm.runInContext('window=globalThis;navigator={onLine:true};dispatchEvent=()=>{};',context);
 for(const name of ['protocol.js','provider.js','client.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/github',name),'utf8'),context);
 vm.runInContext(`
 const values=new Map();localStorage={get length(){return values.size},key:i=>[...values.keys()][i],getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const P=SverkaGitProtocol,current={profile:{id:'fixture-profile',epoch:1,readKey:Buffer.alloc(32,7).toString('base64')},identity:{user:{id:'fixture-user'}},bootstrap:{me:{role:'employee'}}};
 const c=Object.create(SverkaGitClient.Client.prototype);
 Object.assign(c,{store:'fixture',generation:0,config:{},transport:{token:'fixture'},activeWork:new Map(),completed:new Map(),waits:new Map(),checking:false,session:{store:'fixture',current,require:()=>current,info:()=>({user:{id:'fixture-user'}})},recordOperation:async()=>{},status:()=>{},monitor:()=>{}});
 const operation={type:'table',table:'orders',action:'insert',row:{id:'fixture-order',amount:123.45}};
 `,context);return source=>vm.runInContext(source,context);
}
test('Обычная запись возвращает ожидание после надёжного сохранения, не дожидаясь сети',async()=>{
 const run=fixture();
 assert.equal(await run(`(async()=>{
  let release,opts;const network=new Promise(r=>release=r);
  c.provider={prepare:async(op,o)=>{opts=o;return {id:'prepared-command'};},dispatch:()=>network};
  const pending=c.mutate(operation,current,{background:'local'});let timer;
  try{
   const result=await Promise.race([pending,new Promise(r=>timer=setTimeout(()=>r(null),1000))]);
   if(!result?._queued||opts?.refresh!==false)return false;
   const fingerprint=await P.hash(operation),key='sverka-github-request:fixture:fixture-profile:'+fingerprint;
   const stored=await P.openKey(JSON.parse(values.get(key)),current.profile.readKey,{format:'sverka-request-v1',store:'fixture',actor:'fixture-profile',key:fingerprint});
   return stored.final==='prepared-command'&&stored.operation.row.amount===123.45;
  }finally{clearTimeout(timer);release();await pending;}
 })()`),true);
});
test('Обычная проверка подготовки остаётся свежей, локальная подготовка не ждёт общую базу',async()=>{
 const run=fixture();
 assert.equal(await run(`(async()=>{let refreshed=0;current.profile.readKey='fixture';c.session.refresh=async()=>{refreshed++;};c.session.snapshot=async()=>{};const queue={store:'fixture',profile:current.profile,prepare:async()=> 'command'};const p=new SverkaGitProvider.Provider({session:c.session,createQueue:()=>queue});await p.prepare(operation,{refresh:false});if(refreshed)return false;await p.prepare(operation);return refreshed===1;})()`),true);
});
test('Подтверждённая операция по-прежнему ждёт проверенную квитанцию',async()=>{
 const run=fixture();
 assert.equal(await run(`(async()=>{let release,waiting,done=false;const entered=new Promise(r=>waiting=r);c.provider={prepare:async()=>({id:'command'}),dispatch:async()=>{}};c.wait=()=>{waiting();return new Promise(r=>release=r);};const p=c.mutate(operation,current).then(r=>{done=true;return r;});await entered;if(done)return false;release({id:'fixture-order',amount:123.45});return (await p).amount===123.45;})()`),true);
});
test('Одна ожидающая запись не блокирует другие; одновременно обрабатывается не больше четырёх',async()=>{
 const run=fixture();
 assert.equal(await run(`(async()=>{
  c.activeWork.set('already-running',new Promise(()=>{}));c.queue=async()=>({queue:{list:()=>[]}});let started=0;
  c.finishRequest=()=>{started++;return new Promise(()=>{});};
  for(let i=0;i<6;i++){const op={...operation,row:{...operation.row,id:'row-'+i}},hash=await P.hash(op),key='sverka-github-request:fixture:fixture-profile:'+hash;values.set(key,JSON.stringify(await P.sealKey({parts:[],done:0,final:'command-'+i,operation:op},current.profile.readKey,{format:'sverka-request-v1',store:'fixture',actor:'fixture-profile',key:hash})));}
  await SverkaGitClient.Client.prototype.monitor.call(c);await SverkaGitClient.Client.prototype.monitor.call(c);
  return started===3&&c.activeWork.size===4;
 })()`),true);
});
test('Ошибка места на устройстве не выдаёт локальное ожидание за сохранённый запрос',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{let sent=0;c.provider={prepare:async()=>({id:'command'}),dispatch:async()=>{sent++;}};localStorage.setItem=()=>{throw P.error('LOCAL_STORAGE_FAILED');};try{await c.mutate(operation,current,{background:'local'});return false;}catch(e){return e.code==='LOCAL_STORAGE_FAILED'&&sent===0;}})()`),true);
});
test('Одновременная подтверждённая попытка не получает местный ответ вместо квитанции и сохраняет UUID',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{let prepared=0,entered,release,done=false;const waiting=new Promise(r=>entered=r);c.provider={prepare:async()=>{prepared++;return {id:'same-command'};},dispatch:async()=>{}};c.wait=id=>{if(id!=='same-command')throw Error('wrong id');entered();return new Promise(r=>release=r);};const local=c.mutate(operation,current,{background:'local'}),confirmed=c.mutate(operation,current).then(r=>{done=true;return r;});if(!(await local)._local)return false;await waiting;if(done)return false;release({id:'fixture-order'});return (await confirmed).id==='fixture-order'&&prepared===1;})()`),true);
});
test('Событие подтверждения освобождает обновление списка после окончания последней записи',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{const hash=await P.hash(operation),key='sverka-github-request:fixture:fixture-profile:'+hash;values.set(key,JSON.stringify(await P.sealKey({parts:[],done:0,final:'command',operation},current.profile.readKey,{format:'sverka-request-v1',store:'fixture',actor:'fixture-profile',key:hash})));let seen=null;dispatchEvent=e=>{if(e.type==='sverka-github-confirmed')seen=c.activeWork.size;};c.queue=async()=>({queue:{list:()=>[]}});c.finishRequest=async()=>{};await SverkaGitClient.Client.prototype.monitor.call(c);await new Promise(r=>setTimeout(r,0));return seen===0;})()`),true);
});
test('Один повреждённый местный запрос не останавливает отправку остальных и остаётся для проверки',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  const prefix='sverka-github-request:fixture:fixture-profile:';values.set(prefix+'damaged','{broken');
  const hash=await P.hash(operation);values.set(prefix+hash,JSON.stringify(await P.sealKey({parts:[],done:0,final:'same-uuid',operation},current.profile.readKey,{format:'sverka-request-v1',store:'fixture',actor:'fixture-profile',key:hash})));
  const messages=[];c.status=(message,error)=>messages.push({message,error});c.queue=async()=>({queue:{list:()=>[]}});let sent=0;c.finishRequest=async(k,f,r)=>{if(r.final==='same-uuid')sent++;};
  await SverkaGitClient.Client.prototype.monitor.call(c);await new Promise(r=>setTimeout(r,0));
  const isolated=sent===1&&values.get(prefix+'damaged')==='{broken'&&messages.some(m=>m.error&&/поврежд/.test(m.message));
  let warned=false;const bar={textContent:'',classList:{toggle:(name,on)=>{if(name==='warn')warned=on;}}};globalThis.document={getElementById:()=>bar};
  SverkaGitClient.Client.prototype.status.call(c,'');return isolated&&warned&&/поврежд/.test(bar.textContent)&&!JSON.stringify(c.damagedRequests).includes(current.profile.readKey);
 })()`),true);
});
test('Повреждённая ожидающая запись не мешает загрузить доступную базу и остальные местные изменения',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  const prefix='sverka-github-request:fixture:fixture-profile:';values.set(prefix+'damaged','{}');const hash=await P.hash(operation);
  values.set(prefix+hash,JSON.stringify(await P.sealKey({parts:[],done:0,final:'same-uuid',operation},current.profile.readKey,{format:'sverka-request-v1',store:'fixture',actor:'fixture-profile',key:hash})));
  const writes=await c.optimisticWrites();return writes.length===1&&writes[0].id==='fixture-order'&&values.get(prefix+'damaged')==='{}';
 })()`),true);
});
test('Смена пользователя во время отказа расшифровки не маскируется как повреждённая запись',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  values.set('sverka-github-request:fixture:fixture-profile:damaged','{}');P.openKey=async()=>{c.generation++;throw P.error('DECRYPT_FAILED');};
  try{await c.optimisticWrites();return false;}catch(e){return e.code==='SESSION_CHANGED';}
 })()`),true);
});
