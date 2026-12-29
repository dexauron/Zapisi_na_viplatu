// Свежие данные не зависят от медленной отправки старой очереди заказов.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,server,adm,rep,ids}=require('./ui-payouts.cjs');
test.before(async()=>new Promise(r=>server.listen(0,'127.0.0.1',r)));
test.after(()=>new Promise(r=>server.close(r)));
const wait=async condition=>{for(let i=0;i<30;i++){if(condition())return true;await new Promise(r=>setTimeout(r,20));}return false;};
function captureUpdates(w){
 w.document.addEventListener('load',event=>{
  if(event.target.tagName!=='SCRIPT'||!event.target.src.includes('/assets/live-updates.js'))return;
  const watch=w.App.watchUpdates;w.App.watchUpdates=options=>w.fixtureUpdates=watch(options);
 },true);
}
test('Старая смена статуса заказа не удерживает свежий рабочий список',async()=>{
 let release,started=false,bootstrapCalls=0;const hold=new Promise(r=>release=r);
 const old={project:'sb-fixture-auth-token',me:{user_id:adm,role:'admin',active:true,full_name:'Прежняя вымышленная копия'},reps:[{id:rep,full_name:'Тестовый представитель',active:true}],stores:[],orders:[{id:ids[1],rep_id:rep,status:'ordered',amount:10,order_date:'2026-11-20'}],payouts:[],staff:[],access:[],repUsers:[]};
 const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{cache:old,setup(w){
  w.localStorage.setItem('sverka-queue:sb-fixture-auth-token:'+adm,JSON.stringify([{table:'orders',op:'update',id:ids[1],queue_version:2,row:{status:'delivered'}}]));
  w.document.addEventListener('load',event=>{
   if(event.target.tagName!=='SCRIPT'||!event.target.src.includes('/repositories/records.js'))return;
   const create=w.RecordRepository.create;w.RecordRepository.create=client=>{const r=create(client);r.optimistic=true;r.write=async command=>{started=true;await hold;return {data:{id:command.id,...command.row},error:null};};return r;};
  },true);
 },respond:async url=>{if(url.pathname.endsWith('/rpc/app_bootstrap')){bootstrapCalls++;return new Response(JSON.stringify({...old,me:{...old.me,full_name:'Свежий вымышленный профиль'},rep_users:[]}),{status:200,headers:{'Content-Type':'application/json'}});}}});
 try{
  await f.until(()=>started);
  assert.ok(await wait(()=>bootstrapCalls>0&&f.doc.querySelector('#profile-name').textContent.includes('Свежий')),'Свежий набор должен открыться до ответа старой записи');
  assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{release();await new Promise(r=>setTimeout(r,40));f.dom.window.close();}
});
test('Прежняя рабочая копия и очередь защищаются до открытия экрана без сети',async()=>{
 const old={project:'sb-fixture-auth-token',me:{user_id:adm,role:'admin',active:true,full_name:'Тестовый профиль'},reps:[],stores:[],orders:[],payouts:[{id:ids[1],amount:10,status:'to_pay',payout_date:'2026-11-20',comment:'PRIVATE-COPY-FIXTURE'}],staff:[],access:[],repUsers:[]};
 const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{cache:old,state:{online:false},setup(w){w.localStorage.setItem('sverka-queue:sb-fixture-auth-token:'+adm,JSON.stringify([{table:'orders',op:'insert',id:'fixture-order',queue_version:2,row:{amount:10,comment:'PRIVATE-QUEUE-FIXTURE'}}]));}});
 try{
  await f.until(()=>!f.doc.querySelector('#nav').classList.contains('hidden'));
  const raw=Array.from({length:f.dom.window.localStorage.length},(_,i)=>f.dom.window.localStorage.getItem(f.dom.window.localStorage.key(i))).join('\n');
  assert.ok(!raw.includes('PRIVATE-COPY-FIXTURE'),'Рабочая копия не должна оставаться открытым JSON');
  assert.ok(!raw.includes('PRIVATE-QUEUE-FIXTURE'),'Ожидающие изменения тоже должны быть защищены');
  assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.dom.window.close();}
});
test('Связь восстанавливается автоматически при ожидающей старой записи без события online',async()=>{
 let release,started=false,writes=0,bootstrapCalls=0,name='Начальный вымышленный профиль';const hold=new Promise(r=>release=r);
 const old={project:'sb-fixture-auth-token',me:{user_id:adm,role:'admin',active:true,full_name:name},reps:[],stores:[],orders:[{id:ids[1],status:'ordered',amount:10,order_date:'2026-11-20'}],payouts:[],staff:[],access:[],repUsers:[]};
 const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{cache:old,setup(w){
  captureUpdates(w);
  w.localStorage.setItem('sverka-queue:sb-fixture-auth-token:'+adm,JSON.stringify([{table:'orders',op:'update',id:ids[1],queue_version:2,row:{status:'delivered'}}]));
  w.document.addEventListener('load',event=>{
   if(event.target.tagName!=='SCRIPT'||!event.target.src.includes('/repositories/records.js'))return;
   const create=w.RecordRepository.create;w.RecordRepository.create=client=>{const r=create(client);r.optimistic=true;r.write=async command=>{started=true;writes++;await hold;return {data:{id:command.id,...command.row},error:null};};return r;};
  },true);
 },respond:async url=>{if(url.pathname.endsWith('/rpc/app_bootstrap')){bootstrapCalls++;return new Response(JSON.stringify({...old,me:{...old.me,full_name:name},rep_users:[]}),{headers:{'Content-Type':'application/json'}});}}});
 try{
  await f.until(()=>started&&bootstrapCalls>0&&!f.doc.querySelector('#nav').classList.contains('hidden'));
  await new Promise(r=>setImmediate(r));const before=bootstrapCalls;name='Восстановленная вымышленная связь';
  assert.equal(await f.dom.window.fixtureUpdates.tick(),true,'Ожидающая запись не должна запрещать восстановление чтения');
  assert.ok(bootstrapCalls>before);assert.match(f.doc.querySelector('#profile-name').textContent,/Восстановленная/);
  const pending=await f.dom.window.App.localCopy.read('queue',adm);
  assert.equal(pending.length,1);assert.equal(pending[0].id,ids[1]);assert.equal(pending[0].row.status,'delivered');
  assert.equal(writes,1,'Чтение не должно повторно отправлять уже начатую запись');assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{release();await new Promise(r=>setTimeout(r,40));f.dom.window.close();}
});
test('Ожидание квитанции GitHub не блокирует чтение, открытая форма остаётся защищённой',async()=>{
 let bootstrapCalls=0;
 const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{setup:captureUpdates,respond:async url=>{if(url.pathname.endsWith('/rpc/app_bootstrap'))bootstrapCalls++;}});
 try{
  await f.until(()=>!f.doc.querySelector('#nav').classList.contains('hidden'));await new Promise(r=>setImmediate(r));
  f.dom.window.App.sb.activeWork=new Map([['fixture-operation',new Promise(()=>{})]]);
  const watcher=f.dom.window.fixtureUpdates,before=bootstrapCalls;
  assert.equal(await watcher.tick(),true,'Ожидание фонового подтверждения не должно запрещать чтение');assert.ok(bootstrapCalls>before);
  const form=f.dom.window.App.sheet({title:'Вымышленная форма',body:'<input value="Несохранённый текст">'}),after=bootstrapCalls;
  watcher.next=0;assert.equal(await watcher.tick(),false);assert.equal(bootstrapCalls,after);assert.equal(form.body.querySelector('input').value,'Несохранённый текст');
  assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.dom.window.close();}
});
test('После временного обрыва экран сам получает свежие данные при прежнем SHA хранилища',async()=>{
 let reachable=true,bootstrapCalls=0,name='Начальный вымышленный профиль';
 const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{setup:captureUpdates,respond:async url=>{
  if(!url.pathname.endsWith('/rpc/app_bootstrap'))return;
  bootstrapCalls++;if(!reachable)throw TypeError('Failed to fetch');
  return new Response(JSON.stringify({me:{user_id:adm,role:'admin',active:true,full_name:name},reps:[],stores:[],orders:[],payouts:[],staff:[],access:[],rep_users:[]}),{headers:{'Content-Type':'application/json'}});
 }});
 try{
  await f.until(()=>!f.doc.querySelector('#nav').classList.contains('hidden'));await f.copy();
  const watcher=f.dom.window.fixtureUpdates,head='a'.repeat(40);
  watcher.client.transport={token:'fixture',head:async()=>head};watcher.head=head;
  reachable=false;f.dom.window.dispatchEvent(new f.dom.window.Event('online'));
  await f.until(()=>f.doc.querySelector('#offline')?.textContent.includes('сохранённые данные'));
  reachable=true;name='Восстановленная вымышленная связь';const before=bootstrapCalls;
  assert.equal(await watcher.tick(),true,'Тот же SHA не должен удерживать местную копию после обрыва');assert.ok(bootstrapCalls>before);
  assert.match(f.doc.querySelector('#profile-name').textContent,/Восстановленная/);assert.ok(!f.doc.querySelector('#offline').classList.contains('show'));
  assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.dom.window.close();}
});
test('Ошибка чтения не объявляет старый экран обновлённым',async()=>{
 let failed=false;
 const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{setup:captureUpdates,respond:async url=>{
  if(failed&&url.pathname.endsWith('/rpc/app_bootstrap'))return new Response(JSON.stringify({code:'INVALID_VIEW',message:'fixture error'}),{status:409,headers:{'Content-Type':'application/json'}});
 }});
 try{
  await f.until(()=>!f.doc.querySelector('#nav').classList.contains('hidden'));
  await new Promise(r=>setImmediate(r));failed=true;const watcher=f.dom.window.fixtureUpdates;
  assert.equal(await watcher.tick(true),false);
  assert.equal(watcher.pending,true);assert.match(f.doc.querySelector('#offline').textContent,/сохранённые данные/);
  assert.ok(f.dom.window.localStorage.getItem('sb-fixture-auth-token'));
 }finally{f.dom.window.close();}
});
