// Сбой местного журнала и служебная очистка; только вымышленные запросы.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(){
 const context=vm.createContext({crypto:require('node:crypto').webcrypto,TextEncoder,TextDecoder,Buffer,Event,AbortController,DOMException,setTimeout,clearTimeout,console});
 vm.runInContext('window=globalThis;navigator={onLine:true};dispatchEvent=()=>{};',context);
 for(const name of ['protocol.js','client.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/github',name),'utf8'),context);
 vm.runInContext(`
 const values=new Map(),journal=[];let journalFails=false,readFails=false,writes=0,acks=0,sends=0,prepared=0;
 localStorage={get length(){return values.size},key:i=>[...values.keys()][i],getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const bar={textContent:'',flags:{},classList:{toggle:(k,v)=>bar.flags[k]=v}};document={getElementById:()=>bar};
 const P=SverkaGitProtocol;let current={profile:{id:'fixture-profile',readKey:Buffer.alloc(32,7).toString('base64')},identity:{user:{id:'fixture-user'}},bootstrap:{me:{role:'employee'}}};
 App={privateStore:{get:async()=>{if(readFails)throw Error('fixture read failure');return journal.slice();},set:async(k,v)=>{writes++;if(journalFails)throw Error('fixture write failure');journal.splice(0,journal.length,...v);}}};
 const c=Object.assign(Object.create(SverkaGitClient.Client.prototype),{store:'fixture',generation:0,config:{},transport:{token:'fixture'},activeWork:new Map(),completed:new Map(),waits:new Map(),checking:false,
  session:{get current(){return current},require:()=>{if(!current)throw P.error('SESSION_CHANGED');return current;},info:()=>current?{user:current.identity.user}:null,refresh:async()=>({fresh:true})},
  provider:{prepare:async()=>{prepared++;return {id:'same-uuid'};},dispatch:async()=>{sends++;},acknowledge:async()=>{acks++;}},queue:async()=>({queue:{list:()=>[]}})});
 const operation={type:'table',table:'orders',action:'update',row:{amount:77.25},filters:[{column:'id',op:'eq',value:'fixture-order'},{column:'updated_at',op:'eq',value:'2026-11-20T07:00:00Z'}],single:true};
 async function rejected(code='PGRST116'){
  const hash=await P.hash(operation),key='sverka-github-request:fixture:fixture-profile:'+hash;
  const request={parts:[],done:0,final:'same-uuid',uiId:'same-ui-id',operation,status:'rejected',error:{code,message:'Вымышленный отказ'}};
  values.set(key,JSON.stringify(await P.sealKey(request,current.profile.readKey,{format:'sverka-request-v1',store:'fixture',actor:current.profile.id,key:hash})));
  return {key,request};
 }
 function changeAccount(){c.generation++;current={profile:{id:'another-profile'},identity:{user:{id:'another-user'}}};}
 `,context);return source=>vm.runInContext(source,context);
}
test('Отказ общей базы вместе со сбоем журнала сохраняет исходную правку и UUID на устройстве',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  journalFails=true;c.wait=async()=>{throw Object.assign(P.error('PGRST116'),{receipt:true});};
  try{await c.mutate(operation,current);return false;}catch(e){if(e.code!=='PGRST116')return false;}
  const hash=await P.hash(operation),key='sverka-github-request:fixture:fixture-profile:'+hash,raw=values.get(key);if(!raw)return false;
  const r=await P.openKey(JSON.parse(raw),current.profile.readKey,{format:'sverka-request-v1',store:'fixture',actor:current.profile.id,key:hash});
  c.status('');return r.status==='rejected'&&r.final==='same-uuid'&&r.operation.row.amount===77.25&&journal.length===0&&acks===0&&bar.flags.warn&&/правка.*устройстве/i.test(bar.textContent);
 })()`),true);
});
test('Монитор повторяет только сохранение отклонённой правки в журнал, без повторной отправки денег или записи',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  journalFails=true;const {key}=await rejected();await c.monitor();await c.monitor();
  if(!values.has(key)||acks||sends||prepared)return false;
  const fallback=await c.operations();if(!fallback.some(x=>x.id==='same-ui-id'&&x.status==='rejected'))return false;
  c.status('');if(!bar.flags.warn||!/правка.*устройстве/i.test(bar.textContent))return false;
  journalFails=false;await c.monitor();await c.monitor();c.status('');
  return !values.has(key)&&journal[0]?.retryOperation?.row.amount===77.25&&journal[0].id==='same-ui-id'&&acks===1&&sends===0&&prepared===0&&!/правка.*устройстве/i.test(bar.textContent)&&!JSON.stringify(c.unrecordedRejections).includes(Buffer.alloc(32,7).toString('base64'));
 })()`),true);
});
test('Ошибка чтения прежнего журнала не заменяет его пустым и не удаляет отклонённый запрос',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{journal.push({id:'older-entry'});readFails=true;const {key,request}=await rejected();await c.clearRejected(key,request);return values.has(key)&&writes===0&&acks===0&&journal[0].id==='older-entry';})()`),true);
});
test('При исправном журнале обычный отказ сохраняет попытку для явного повтора и освобождает исходный запрос',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{const {key,request}=await rejected();await c.clearRejected(key,request);return !values.has(key)&&journal[0].status==='rejected'&&journal[0].retryOperation.row.amount===77.25&&acks===1&&sends===0;})()`),true);
});
test('Отказ из-за изменившейся записи не становится разрешением на автоматический повтор',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{journalFails=true;const {key,request}=await rejected('40001');await c.clearRejected(key,request);if(!values.has(key))return false;journalFails=false;await c.clearRejected(key,request);return !values.has(key)&&!journal[0].retryOperation&&sends===0&&prepared===0;})()`),true);
});
test('Смена пользователя во время записи журнала сохраняет исходный запрос прежнего пользователя',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{const {key,request}=await rejected();App.privateStore.get=async()=>{changeAccount();return [];};try{await c.clearRejected(key,request);}catch(e){if(e.code!=='SESSION_CHANGED')return false;}return values.has(key)&&acks===0&&writes===0;})()`),true);
});
test('Смена пользователя во время служебного подтверждения не удаляет исходную правку',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{const {key,request}=await rejected();c.provider.acknowledge=async()=>{changeAccount();};try{await c.clearRejected(key,request);}catch(e){if(e.code!=='SESSION_CHANGED')return false;}return values.has(key);})()`),true);
});
test('Свежие данные открываются, пока очистка старого подтверждения ещё ждёт сеть',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  const key='sverka-github-request:fixture:fixture-profile:completed';values.set(key,'confirmed-fixture');c.completed.set(key,'old-command');let release,entered,returned=false;
  const blocked=new Promise(r=>release=r),started=new Promise(r=>entered=r);c.provider.acknowledge=async()=>{entered();await blocked;};
  const pending=c.run({type:'rpc',name:'app_bootstrap',args:{}}).then(value=>{returned=value.fresh===true;});
  await started;await new Promise(r=>setTimeout(r,0));const independent=returned&&values.has(key);release();await pending;await c.cleanCompleted();return independent&&!values.has(key);
 })()`),true);
});
test('Отмена чтения распознаётся, пока фоновая очистка ждёт сеть',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  const key='sverka-github-request:fixture:fixture-profile:completed';values.set(key,'confirmed-fixture');c.completed.set(key,'old-command');let release,entered,aborted=false;
  const blocked=new Promise(r=>release=r),started=new Promise(r=>entered=r),ctl=new AbortController();c.provider.acknowledge=async()=>{entered();await blocked;};
  const refresh=c.session.refresh;c.session.refresh=async()=>{const result=await refresh();await started;ctl.abort();return result;};
  // Запускаем служебную работу независимо от чтения, как при соседней вкладке.
  const cleanup=c.cleanCompleted();await started;
  const pending=c.run({type:'rpc',name:'app_bootstrap',args:{}},{signal:ctl.signal}).catch(e=>{aborted=e.name==='AbortError';});
  await new Promise(r=>setTimeout(r,10));const independent=aborted;release();await Promise.all([pending,cleanup]);return independent;
 })()`),true);
});
test('Параллельная очистка не дублирует подтверждение и отменяется после смены учётки',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  const key='sverka-github-request:fixture:fixture-profile:completed';values.set(key,'confirmed-fixture');c.completed.set(key,'old-command');let release,entered;
  const blocked=new Promise(r=>release=r),started=new Promise(r=>entered=r);c.provider.acknowledge=async()=>{acks++;entered();await blocked;};
  const a=c.cleanCompleted().catch(()=>{});await started;const b=c.cleanCompleted().catch(()=>{});changeAccount();release();await Promise.all([a,b]);return acks===1&&values.has(key)&&c.completed.has(key);
 })()`),true);
});
test('Один проход очистки ограничен четырьмя подтверждениями и не касается другой учётки или сохранённого импорта',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  const foreign='sverka-github-request:fixture:another-profile:completed',retained='sverka-github-request:fixture:fixture-profile:import';values.set(foreign,'foreign');values.set(retained,'retained-import');c.completed.set(foreign,'foreign-command');
  for(let i=0;i<7;i++){const key='sverka-github-request:fixture:fixture-profile:'+i;values.set(key,'confirmed');c.completed.set(key,'command-'+i);}
  await c.cleanCompleted();if(acks!==4||!values.has(foreign)||!values.has(retained))return false;await c.cleanCompleted();return acks===7&&c.completed.size===1&&values.has(retained)&&values.has(foreign);
 })()`),true);
});
test('Сетевой отказ служебной очистки оставляет запрос для следующего прохода и не мешает чтению',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  const key='sverka-github-request:fixture:fixture-profile:completed';values.set(key,'confirmed');c.completed.set(key,'old-command');let failing=true;
  c.provider.acknowledge=async()=>{acks++;if(failing)throw P.error('GITHUB_503');};await c.cleanCompleted();if(!values.has(key))return false;
  const data=await c.run({type:'rpc',name:'app_bootstrap',args:{}});failing=false;await c.cleanCompleted();return data.fresh&&!values.has(key)&&acks>=2;
 })()`),true);
});
test('Несколько неисправных подтверждений не занимают все последующие проходы очистки',async()=>{
 const run=fixture();assert.equal(await run(`(async()=>{
  const prefix='sverka-github-request:fixture:fixture-profile:';
  for(let i=0;i<5;i++){values.set(prefix+i,'confirmed');c.completed.set(prefix+i,'command-'+i);}
  c.provider.acknowledge=async id=>{if(id!=='command-4')throw P.error('INVALID_RECEIPT');};
  await c.cleanCompleted();await c.cleanCompleted();return !values.has(prefix+4)&&[0,1,2,3].every(i=>values.has(prefix+i));
 })()`),true);
});
