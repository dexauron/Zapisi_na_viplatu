'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const P=require('../assets/github/protocol.js'),S=require('../assets/github/store.cjs'),{Queue}=require('../assets/github/queue.js'),{ImportJob}=require('../assets/github/import-job.js'),{plan}=require('../assets/github/import-plan.js');
let broker;const brokerKeys=()=>broker||(broker=P.brokerKeys());
async function fixture(){
 const keys=await brokerKeys(),identity=await P.identity(),profile={id:randomUUID(),epoch:1,...identity,readKey:randomBytes(32).toString('base64')};
 const data=new Map(),receipts=new Map(),sent=[],tails=new Map();let failJobSave=false,failSend=false;
 const storage={getItem:k=>data.get(k)||null,setItem:(k,v)=>{if(failJobSave&&k.startsWith('sverka-github-import:')){failJobSave=false;throw new Error('quota');}data.set(k,v);},removeItem:k=>data.delete(k)};
 const withLock=async(name,run)=>{const prior=tails.get(name)||Promise.resolve();let release;const next=new Promise(r=>release=r);tails.set(name,next);await prior;try{return await run();}finally{release();}};
 const config={store:'test',profile,brokerPublicKey:keys.publicKey,storage,send:async e=>{sent.push(e);if(failSend)throw new Error('timeout');return sent.length;},readReceipt:async a=>receipts.get(a)||null};
 const queue=new Queue(config),jobConfig={queue,storage,withLock},jobs=new ImportJob(jobConfig);
 const input=plan({p_import:randomUUID(),groups:[{fields:['inc'],rows:Array.from({length:180},(_,i)=>({num:String(i).padStart(9,'0'),kontr:'Вымышленный поставщик '.repeat(8),inc:'123.45'}))}]});
 async function confirm(id,ok=true){const item=queue.load(id),audience=profile.id+'_'+id;receipts.set(audience,await S.sealKey({fingerprint:item.fingerprint,result:ok?{ok:true,data:{added:1}}:{ok:false,error:{code:'22023'}}},profile.readKey,{store:'test',audience,revision:1}));}
 return {queue,jobs,jobConfig,input,data,sent,config,confirm,failSave:()=>{failJobSave=true;},failSend:()=>{failSend=true;}};
}
test('Завершение отправляется только после подтверждения каждой пачки; перезапуск продолжает прежние UUID',async()=>{
 const f=await fixture(),created=await f.jobs.create(f.input);assert.equal(f.sent.length,0);assert.ok(created.ids.length>2);
 const same=await f.jobs.create(f.input);assert.deepEqual(same.ids,created.ids);
 let job=created;
 for(let i=0;i<created.ids.length;i++){
  job=await new ImportJob(f.jobConfig).advance(created.importId);assert.equal(job.status,'pending');assert.equal(job.next,i);
  await f.confirm(created.ids[i]);job=await new ImportJob(f.jobConfig).advance(created.importId);assert.equal(job.next,i+1);
 }
 assert.equal(job.status,'completed');assert.equal(f.sent.length,created.ids.length);
 const last=await P.unpack(f.sent.at(-1),(await brokerKeys()).privateKey,'test');assert.equal(last.body.operation.name,'finish_import');
});
test('Сбой сохранения после подтверждения не теряет запрос и не применяет его повторно',async()=>{
 const f=await fixture(),job=await f.jobs.create(f.input);await f.jobs.advance(job.importId);await f.confirm(job.ids[0]);f.failSave();
 await assert.rejects(f.jobs.advance(job.importId),{code:'LOCAL_STORAGE_FAILED'});assert.ok(f.queue.load(job.ids[0]));
 const resumed=await new ImportJob(f.jobConfig).advance(job.importId);assert.equal(resumed.next,1);assert.equal(f.sent.length,1);
});
test('Потерянный ответ отправки восстанавливается по receipt до повторной отправки',async()=>{
 const f=await fixture(),job=await f.jobs.create(f.input);f.failSend();await assert.rejects(f.jobs.advance(job.importId),{code:'QUEUE_SEND_UNKNOWN'});
 await f.confirm(job.ids[0]);const next=await f.jobs.advance(job.importId);assert.equal(next.next,1);assert.equal(f.sent.length,1);
});
test('Отказ останавливает импорт и не отправляет finish; задания не содержат открытых строк и ключей',async()=>{
 const f=await fixture(),job=await f.jobs.create(f.input);await f.jobs.advance(job.importId);await f.confirm(job.ids[0],false);
 assert.equal((await f.jobs.advance(job.importId)).status,'rejected');await f.jobs.advance(job.importId);assert.equal(f.sent.length,1);
 const raw=JSON.stringify([...f.data.values()]);for(const secret of ['Вымышленный поставщик','123.45',f.config.profile.readKey,f.config.profile.privateKey.d])assert.ok(!raw.includes(secret));
});
test('Две вкладки создают один набор UUID и не перезаписывают курсор',async()=>{
 const f=await fixture();const [a,b]=await Promise.all([f.jobs.create(f.input),new ImportJob(f.jobConfig).create(f.input)]);assert.deepEqual(a.ids,b.ids);
 await Promise.all([f.jobs.advance(a.importId),new ImportJob(f.jobConfig).advance(a.importId)]);assert.equal(f.sent.length,1);
});
test('Другой план с прежним import_id и неполный план отклоняются до отправки',async()=>{
 const f=await fixture();await f.jobs.create(f.input);
 const changed=structuredClone(f.input);changed.operations[0].args.p_rows[0].inc='0.01';await assert.rejects(f.jobs.create(changed),{code:'IMPORT_JOB_CONFLICT'});
 const bad=structuredClone(f.input);bad.importId=randomUUID();bad.operations.reverse();await assert.rejects(f.jobs.create(bad),{code:'INVALID_IMPORT_JOB'});assert.equal(f.sent.length,0);
});
test('Ошибка создания задания не отправляет пачки и удаляет подготовленные запросы',async()=>{
 const f=await fixture();f.failSave();await assert.rejects(f.jobs.create(f.input),{code:'LOCAL_STORAGE_FAILED'});
 assert.equal(f.sent.length,0);assert.equal(f.data.size,0);
});
test('Просроченная неподтверждённая пачка требует проверки и не запускает следующие',async()=>{
 const f=await fixture(),job=await f.jobs.create(f.input);await f.jobs.advance(job.importId);
 f.queue.now=()=>Date.now()+26*60*60*1000;
 assert.equal((await f.jobs.advance(job.importId)).status,'needs_review');await f.jobs.advance(job.importId);assert.equal(f.sent.length,1);
});
test('Смена ключа или эпохи не открывает чужое задание',async()=>{
 const f=await fixture(),job=await f.jobs.create(f.input);
 for(const patch of [{epoch:2},{readKey:randomBytes(32).toString('base64')}]){
  const other=new ImportJob({...f.jobConfig,queue:new Queue({...f.config,profile:{...f.config.profile,...patch}})});
  await assert.rejects(other.load(job.importId),{code:'DECRYPT_FAILED'});
 }
 assert.equal(f.sent.length,0);
});

test('Потеря локального запроса при старом курсоре восстанавливается из прежнего ответа сервера',async()=>{
 const f=await fixture(),job=await f.jobs.create(f.input);await f.jobs.advance(job.importId);await f.confirm(job.ids[0]);f.queue.forget(job.ids[0]);
 const resumed=await new ImportJob(f.jobConfig).advance(job.importId);assert.equal(resumed.next,1);assert.equal(f.sent.length,1);
});
test('Если запрос и серверный ответ отсутствуют, новое действие не придумывается',async()=>{
 const f=await fixture(),job=await f.jobs.create(f.input);f.queue.forget(job.ids[0]);
 assert.equal((await f.jobs.advance(job.importId)).status,'needs_review');assert.equal(f.sent.length,0);
});
