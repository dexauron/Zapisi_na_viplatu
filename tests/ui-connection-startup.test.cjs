// Реальный экран запуска, управляемое ожидание входа, только вымышленные ответы.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,server,adm,rep,ids}=require('./ui-payouts.cjs');
test.before(async()=>new Promise(r=>server.listen(0,'127.0.0.1',r)));
test.after(()=>new Promise(r=>server.close(r)));
const wait=async condition=>{for(let i=0;i<30;i++){if(condition())return true;await new Promise(r=>setTimeout(r,20));}return false;};
async function delayed({cache,deny=false,setup}={}){
 let release,enter,calls=0;
 const hold=new Promise(r=>release=r),entered=new Promise(r=>enter=r);
 const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{cache,setup(w){
  setup?.(w);
  const timer=w.setTimeout.bind(w);w.setTimeout=(fn,ms,...args)=>{if(ms===25000)w.fixtureStartupWatchdog=fn;return timer(fn,ms===6000?60:ms,...args);};
  w.document.addEventListener('load',e=>{
   if(e.target.tagName!=='SCRIPT'||!e.target.src.includes('/assets/common.js'))return;
   const auth=w.App.sb.auth,get=auth.getSession.bind(auth);
   auth.getSession=async()=>{calls++;const result=await get();enter();await hold;return deny?{data:{session:null},error:{code:'ACCESS_DENIED',status:403,message:'Вымышленный отказ доступа'}}:result;};
  },true);
 }});
 await entered;return {...f,release,calls:()=>calls};
}
const ownCache=()=>({project:'sb-fixture-auth-token',me:{user_id:adm,role:'admin',active:true,full_name:'Сохранённый профиль'},reps:[{id:rep,full_name:'Тестовый торговый',active:true}],stores:[],orders:[],payouts:[{id:ids[1],rep_id:rep,amount:50,status:'to_pay',payout_date:'2026-11-20'}],staff:[],access:[],repUsers:[],savedAt:'2026-11-19T10:00:00Z'});
test('Ожидание медленного успешного входа не выдаётся за отсутствие связи через шесть секунд',async()=>{
 const f=await delayed();
 try{
  await new Promise(r=>setTimeout(r,130));
  const notice=f.doc.querySelector('#boot-error');
  assert.ok(notice.hidden||!/не удалось|нет связи|восстановить связь/i.test(notice.textContent),'Пока ответ ещё ожидается, нельзя объявлять отсутствие связи');
  assert.ok(f.doc.querySelector('#login').classList.contains('hidden'));assert.equal(f.calls(),1);
 }finally{f.release();await f.until(()=>!f.doc.querySelector('#nav').classList.contains('hidden'));f.dom.window.close();}
});
test('Поздний успешный ответ сам открывает данные без ожидания повторного опроса',async()=>{
 const f=await delayed();
 try{
  await new Promise(r=>setTimeout(r,130));assert.equal(f.calls(),1);f.release();
  assert.ok(await wait(()=>!f.doc.querySelector('#nav').classList.contains('hidden')),'Успешный ответ должен завершить уже начатую загрузку');
  assert.ok(f.doc.querySelector('#boot-error').hidden);assert.ok(f.calls()<=2,'Повторная проверка сеанса допустима для заголовка рабочего RPC');assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.release();f.dom.window.close();}
});
test('Своя прежняя копия доступна при долгом входе и автоматически заменяется свежими данными',async()=>{
 const f=await delayed({cache:ownCache()});
 try{
  await f.until(()=>f.doc.querySelector('[data-pay]'));assert.match(f.doc.querySelector('#profile-name').textContent,/Сохранённый профиль/);
  assert.match(f.doc.querySelector('#offline').textContent,/сохранённые данные/);assert.equal(f.calls(),1);f.release();
  assert.ok(await wait(()=>f.doc.querySelector('#profile-name').textContent.includes('Тестовый администратор')));
  assert.ok(!f.doc.querySelector('#offline').classList.contains('show'));assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.release();f.dom.window.close();}
});
test('Настоящий отказ доступа после долгого входа закрывает сохранённый экран',async()=>{
 const f=await delayed({cache:ownCache(),deny:true});
 try{
  await f.until(()=>f.doc.querySelector('[data-pay]'));f.release();
  assert.ok(await wait(()=>!f.doc.querySelector('#login').classList.contains('hidden')));
  assert.ok(f.doc.querySelector('#nav').classList.contains('hidden'));assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.release();f.dom.window.close();}
});
test('Ручной выход во время ожидания не отменяется поздним ответом прежнего входа',async()=>{
 const f=await delayed({cache:ownCache()});
 try{
  await f.until(()=>f.doc.querySelector('[data-pay]'));f.click('#nav-more');f.click('#logout');
  await f.until(()=>!f.doc.querySelector('#login').classList.contains('hidden'));f.release();await new Promise(r=>setTimeout(r,160));
  assert.ok(f.doc.querySelector('#nav').classList.contains('hidden'));assert.ok(!f.doc.querySelector('#login').classList.contains('hidden'));
  assert.equal(f.dom.window.localStorage.getItem('sb-fixture-auth-token'),null);assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.release();f.dom.window.close();}
});
test('Новый вход после выхода не ждёт незавершённого запроса прежней учётки',async()=>{
 const f=await delayed({cache:ownCache()}),next='99999999-9999-4999-8999-999999999999';
 try{
  await f.until(()=>f.doc.querySelector('[data-pay]'));f.click('#nav-more');f.click('#logout');await f.until(()=>!f.doc.querySelector('#login').classList.contains('hidden'));
  const sb=f.dom.window.App.sb,rpc=sb.rpc.bind(sb);
  sb.auth.signInWithPassword=async()=>{f.dom.window.localStorage.setItem(sb.auth.storageKey,JSON.stringify({user:{id:next}}));return {error:null};};
  sb.auth.getSession=async()=>({data:{session:{user:{id:next}}},error:null});
  sb.rpc=(name,...args)=>name==='app_bootstrap'?{abortSignal:async()=>({data:{me:{user_id:next,role:'employee',active:true,full_name:'Новая учётная запись'},staff:[],reps:[],stores:[],orders:[],payouts:[],access:[],rep_users:[]},error:null})}:rpc(name,...args);
  f.doc.querySelector('#l-user').value='fixture-next';f.doc.querySelector('#l-pass').value='fixture-only';f.click('#login button[type=submit]');
  assert.ok(await wait(()=>!f.doc.querySelector('#nav').classList.contains('hidden')&&f.doc.querySelector('#profile-name').textContent.includes('Новая учётная запись')));
  f.release();await new Promise(r=>setTimeout(r,100));assert.match(f.doc.querySelector('#profile-name').textContent,/Новая учётная запись/);
  assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.release();f.dom.window.close();}
});
test('Во время долгой загрузки можно открыть проверку связи без повторного входа и финансовых записей',async()=>{
 const f=await delayed();
 try{
  await f.until(()=>f.doc.querySelector('[data-boot-netcheck]'));f.click('[data-boot-netcheck]');
  await f.until(()=>f.doc.querySelector('#ncn')?.textContent);
  assert.match(f.doc.querySelector('#nc').textContent,/HTTP 200/);assert.equal(f.calls(),1);assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.release();f.dom.window.close();}
});
test('Сторож запуска отличает долгое ожидание ответа от настоящей ошибки скрипта',async()=>{
 const f=await delayed();
 try{
  await new Promise(r=>setTimeout(r,130));assert.equal(typeof f.dom.window.fixtureStartupWatchdog,'function');
  f.dom.window.fixtureStartupWatchdog();assert.match(f.doc.querySelector('#boot-error h1').textContent,/Загружаем данные/);
  f.dom.window.dispatchEvent(new f.dom.window.ErrorEvent('error',{filename:'/assets/app.js',message:'fixture script failure'}));
  assert.match(f.doc.querySelector('#boot-error h1').textContent,/Не удалось загрузить/);assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.release();f.dom.window.close();}
});
test('Позднее чтение старой местной копии не заменяет уже открытые свежие данные',async()=>{
 let releaseCopy,entered;const hold=new Promise(r=>releaseCopy=r),started=new Promise(r=>entered=r);
 const f=await delayed({cache:ownCache(),setup(w){w.document.addEventListener('load',event=>{
  if(event.target.tagName!=='SCRIPT'||!event.target.src.includes('/repositories/local-copy.js'))return;
  const create=w.LocalCopyRepository.create;
  w.LocalCopyRepository.create=options=>{const r=create(options),read=r.read;let copies=0;r.read=async(slot,...args)=>{if(slot==='copy'&&++copies===2){entered();await hold;return ownCache();}return read(slot,...args);};return r;};
 },true);}});
 try{
  await started;f.release();assert.ok(await wait(()=>f.doc.querySelector('#profile-name').textContent.includes('Тестовый администратор')));
  releaseCopy();await new Promise(r=>setTimeout(r,60));assert.match(f.doc.querySelector('#profile-name').textContent,/Тестовый администратор/);assert.ok(!f.doc.querySelector('#offline').classList.contains('show'));assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{releaseCopy();f.release();f.dom.window.close();}
});
