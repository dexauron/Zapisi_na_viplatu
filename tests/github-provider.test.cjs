'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,randomBytes}=require('node:crypto');
const P=require('../assets/github/protocol.js'),S=require('../assets/github/store.cjs'),{Provider}=require('../assets/github/provider.js'),{Queue}=require('../assets/github/queue.js');
let keys;const broker=()=>keys||(keys=P.brokerKeys());
async function fixture(){
 const profile={id:randomUUID(),epoch:1,...await P.identity(),readKey:randomBytes(32).toString('base64')},userId=randomUUID(),map=new Map(),sent=[],receipts=new Map();
 const storage={get length(){return map.size;},key:i=>[...map.keys()][i]??null,getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const current={profile};let active=current,failSend=false,refresh=async()=>({me:{user_id:userId}}),readReceipt=async a=>receipts.get(a)||null;
 const session={store:'provider_test',generation:0,require:()=>{if(!active)throw P.error('SESSION_REQUIRED');return active;},refresh:()=>refresh(),snapshot:async names=>({head:'a'.repeat(40),bootstrap:{me:{user_id:userId}},tables:Object.fromEntries(names.map(n=>[n,[]]))})};
 const queue=new Queue({store:session.store,profile,brokerPublicKey:(await broker()).publicKey,storage,send:async envelope=>{sent.push(envelope);if(failSend)throw new Error('network');return sent.length;},readReceipt:a=>readReceipt(a)});
 const config={session,createQueue:()=>queue},provider=new Provider(config);
 async function response(id,ok=true){const item=queue.load(id),audience=profile.id+'_'+id;receipts.set(audience,await S.sealKey({fingerprint:item.fingerprint,result:ok?{ok:true,data:{id:'fictional',amount:'123.45'}}:{ok:false,error:{code:'40001'}}},profile.readKey,{store:session.store,audience,revision:1}));}
 return {provider,queue,session,config,map,sent,response,profile,userId,fail:()=>{failSend=true;},exit:()=>{active=null;session.generation++;},refresh:f=>{refresh=f;},receipt:f=>{readReceipt=f;}};
}
test('Источник отдаёт связанный набор экрана, а подготовка не объявляет запись сохранённой',async()=>{
 const f=await fixture(),data=await f.provider.load(['orders']);assert.equal(data.bootstrap.me.user_id,f.userId);assert.deepEqual(data.tables.orders,[]);
 const prepared=await f.provider.prepare({type:'rpc',name:'set_payout_paid',args:{p_id:randomUUID(),p_paid:true}});
 assert.equal(prepared.status,'prepared');assert.equal(f.sent.length,0);
 assert.equal((await f.provider.dispatch(prepared.id)).status,'pending');assert.equal(f.sent.length,1);
 await assert.rejects(f.provider.acknowledge(prepared.id),{code:'COMMAND_NOT_FINISHED'});
 assert.deepEqual((await f.provider.pending()).map(x=>x.id),[prepared.id]);
});
test('Подтверждение хранится до явного приёма экраном и доступно после перезапуска источника',async()=>{
 const f=await fixture(),r=await f.provider.prepare({type:'rpc',name:'review_debt_item'});await f.provider.dispatch(r.id);await f.response(r.id);
 const resumed=new Provider(f.config),result=await resumed.dispatch(r.id);assert.equal(result.status,'confirmed');assert.equal(result.result.data.amount,'123.45');assert.equal(f.sent.length,1);assert.ok(f.queue.load(r.id));
 await resumed.acknowledge(r.id);assert.equal((await resumed.pending()).length,0);
});
test('Неизвестная доставка сохраняет UUID; после receipt повтор не отправляется',async()=>{
 const f=await fixture(),r=await f.provider.prepare({type:'rpc',name:'set_payout_paid'});f.fail();
 const pending=await f.provider.dispatch(r.id);assert.equal(pending.status,'pending');assert.equal(pending.deliveryUnknown,true);assert.ok(f.queue.load(r.id));
 await f.response(r.id);assert.equal((await new Provider(f.config).dispatch(r.id)).status,'confirmed');assert.equal(f.sent.length,1);
});
test('Отказ остаётся отказом и не теряет сведения для проверки',async()=>{
 const f=await fixture(),r=await f.provider.prepare({type:'rpc',name:'update_debt_check'});await f.response(r.id,false);
 const result=await f.provider.checkResult(r.id);assert.equal(result.status,'rejected');assert.equal(result.result.error.code,'40001');assert.ok(f.queue.load(r.id));assert.equal(f.sent.length,0);
});
test('Одновременная отправка одного UUID не создаёт два запроса в пределах страницы',async()=>{
 const f=await fixture(),r=await f.provider.prepare({type:'rpc',name:'reconcile'});
 const [a,b]=await Promise.all([f.provider.dispatch(r.id),f.provider.dispatch(r.id)]);assert.equal(a.id,b.id);assert.equal(f.sent.length,1);
});
test('Выход во время проверки receipt не применяет ответ и не отправляет команду',async()=>{
 const f=await fixture(),r=await f.provider.prepare({type:'rpc',name:'set_payout_paid'});let release,entered;
 const started=new Promise(r=>entered=r);f.receipt(()=>{entered();return new Promise(r=>release=r);});
 const pending=f.provider.dispatch(r.id);await started;f.exit();release(null);await assert.rejects(pending,{code:'SESSION_REQUIRED'});assert.equal(f.sent.length,0);assert.ok(f.queue.load(r.id));
});
test('Сбой проверки доступа не разрешает отправку; очередь другой учётки не принимается',async()=>{
 const f=await fixture();f.refresh(async()=>{throw P.error('ACCESS_DENIED');});await assert.rejects(f.provider.prepare({type:'rpc'}),{code:'ACCESS_DENIED'});assert.equal(f.sent.length,0);assert.equal(f.map.size,0);
 f.refresh(async()=>({}));const wrong=new Provider({...f.config,createQueue:()=>({...f.queue,profile:{...f.profile,id:randomUUID()}})});
 await assert.rejects(wrong.prepare({type:'rpc'}),{code:'INVALID_PROVIDER_QUEUE'});
});
test('Локальный список ожидающих не содержит операций, сумм, имён и ключей',async()=>{
 const f=await fixture(),r=await f.provider.prepare({type:'rpc',args:{name:'Вымышленный поставщик',amount:'777.99'}}),raw=JSON.stringify([...f.map.values()])+JSON.stringify(await f.provider.pending());
 for(const value of ['Вымышленный поставщик','777.99',f.profile.readKey,f.profile.privateKey.d])assert.ok(!raw.includes(value));assert.equal((await f.provider.pending())[0].id,r.id);
});
test('Проверка статуса параллельно с отправкой не поглощает саму отправку',async()=>{
 const f=await fixture(),r=await f.provider.prepare({type:'rpc',name:'reconcile'});let entered,release;
 const started=new Promise(r=>entered=r);let count=0;
 f.receipt(async()=>{if(count++===0){entered();await new Promise(r=>release=r);}return null;});
 const check=f.provider.checkResult(r.id);await started;const sent=f.provider.dispatch(r.id);release();
 await Promise.all([check,sent]);assert.equal(f.sent.length,1);
});
