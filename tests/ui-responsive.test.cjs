// Реальные формы и аварийная HTML-страница; сеть и данные только вымышленные.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,server,adm,rep,ids}=require('./ui-payouts.cjs');
test.before(async()=>new Promise(r=>server.listen(0,'127.0.0.1',r)));
test.after(()=>new Promise(r=>server.close(r)));
const base=()=> 'http://127.0.0.1:'+server.address().port;
const wait=async condition=>{for(let i=0;i<50;i++){if(condition())return true;await new Promise(r=>setTimeout(r,20));}return false;};
function denyCopyWrites(w,blocked,failed=()=>{}){
 w.document.addEventListener('load',event=>{
  if(event.target.tagName!=='SCRIPT'||!event.target.src.includes('/repositories/local-copy.js'))return;
  const create=w.LocalCopyRepository.create;
  w.LocalCopyRepository.create=options=>{const r=create(options),write=r.write;r.write=async(slot,...args)=>{if(slot==='copy'&&blocked()){failed();throw new w.DOMException('fixture quota','QuotaExceededError');}return write(slot,...args);};return r;};
 },true);
}
test('Обычная форма закрывается после местного сохранения и не ждёт подтверждения прежней очереди',async()=>{
 let release;const network=new Promise(r=>release=r),writes=[];
 const f=await fixture(base(),'/app.html',390,{setup(w){
  w.localStorage.setItem('sverka-queue:sb-fixture-auth-token:'+adm,JSON.stringify(Array.from({length:4},(_,i)=>({table:'orders',op:'insert',id:'offline-'+i,queue_version:2,row:{rep_id:rep,amount:10,order_date:'2026-11-20'}}))));
  w.document.addEventListener('load',event=>{
   if(event.target.tagName!=='SCRIPT'||!event.target.src.includes('/repositories/records.js'))return;
   const create=w.RecordRepository.create;w.RecordRepository.create=client=>{const repo=create(client);repo.optimistic=true;repo.write=async(command,options)=>{writes.push(options);if(options.background)return {data:{_queued:true,_local:true},error:null};await network;return {data:{id:command.id,...command.row},error:null};};return repo;};
  },true);
 }});
 try{
  await f.until(()=>f.doc.querySelector('[data-pay="'+ids[1]+'"]'));f.click('[data-pay="'+ids[1]+'"]');f.click('.sheet [data-act=edit]');
  const amount=f.doc.querySelector('.sheet [name=amount]');amount.value='77,25';f.click('.sheet [data-act=save]');
  assert.ok(await wait(()=>!f.doc.querySelector('.sheet')),'Форма не должна ждать старые сетевые подтверждения');
  assert.ok(writes.length>=5);assert.ok(writes.every(o=>o.background));assert.match(f.doc.querySelector('.toast').textContent,/На устройстве.*ожидает подтверждения/);
  const cache=await f.copy(),row=cache.payouts.find(p=>p.id===ids[1]);
  assert.equal(row.amount,77.25);assert.equal(row._pending,true);assert.ok(cache.lastSync);assert.ok(cache.savedAt);assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{release();f.dom.window.close();}
});
test('Отдельная страница выгружает свою копию без сети и без запуска основного приложения',async()=>{
 const cache={project:'sb-fixture-auth-token',me:{user_id:adm,role:'admin',active:true},reps:[],stores:[],orders:[],payouts:[{id:'00007',amount:12.34,payout_date:'2026-11-20',status:'to_pay',_pending:true}],lastSync:'2026-11-19T10:00:00Z',historyFrom:'2026-09-01'};
 let blob,download,revoked=false;
 const f=await fixture(base(),'/recovery.html',390,{cache,state:{online:false},setup(w){
  w.Blob=Blob;w.URL.createObjectURL=value=>{blob=value;return 'blob:fixture';};w.URL.revokeObjectURL=()=>{revoked=true;};w.HTMLAnchorElement.prototype.click=function(){download=this.download;};
 }});
 try{
  await f.until(()=>!f.doc.querySelector('#recovery-download').disabled);assert.equal(f.dom.window.App,undefined);assert.equal(f.dom.window.RecordService,undefined);
  assert.match(f.doc.querySelector('#recovery-status').textContent,/выплат — 1/);f.click('#recovery-download');await f.until(()=>download);
  assert.match(download,/\.xml$/);const content=await blob.text();assert.ok(content.includes('00007'));assert.ok(content.includes('Неподтверждённые записи'));assert.ok(content.includes('12.34'));assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
  f.dom.window.dispatchEvent(new f.dom.window.StorageEvent('storage',{key:'sb-fixture-auth-token',newValue:null}));
  assert.ok(f.doc.querySelector('#recovery-download').disabled);assert.equal(f.doc.querySelector('#recovery-result a'),null);assert.ok(revoked);
 }finally{f.dom.window.close();}
});
test('Прежняя обычная выгрузка подгружает новый сервис и выдаёт корректный файл Excel',async()=>{
 let blob,download;
 const f=await fixture(base(),'/app.html',390,{setup(w){w.Blob=Blob;w.URL.createObjectURL=value=>{blob=value;return 'blob:fixture';};w.URL.revokeObjectURL=()=>{};w.HTMLAnchorElement.prototype.click=function(){download=this.download;};}});
 try{
  await f.until(()=>f.doc.querySelector('[data-pay]'));assert.equal(f.dom.window.ExcelService,undefined);
  await f.dom.window.App.toExcel('Тестовая выгрузка',['Код','Сумма'],[['00007',12.34]]);
  assert.equal(download,'Тестовая выгрузка.xml');const XLSX=require('../vendor/xlsx.core.min.js'),wb=XLSX.read(Buffer.from(await blob.arrayBuffer()),{type:'buffer'});
  assert.equal(wb.Sheets['Лист1'].A2.v,'00007');assert.equal(wb.Sheets['Лист1'].B2.v,12.34);assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.dom.window.close();}
});
test('Отказ записи местной копии виден на рабочем экране, даже если общая база загрузилась',async()=>{
 let failed=0;
 const f=await fixture(base(),'/app.html',390,{setup(w){denyCopyWrites(w,()=>true,()=>failed++);}});
 try{
  await f.until(()=>f.doc.querySelector('[data-pay]')&&failed>0);await f.until(()=>/копия.*не сохранена/i.test(f.doc.querySelector('#offline')?.textContent));
  const bar=f.doc.querySelector('#offline');assert.ok(bar.classList.contains('show'));
  assert.match(bar.textContent,/копия.*не сохранена/i);assert.match(bar.textContent,/Excel.*недоступен/i);
  assert.equal(f.dom.window.localStorage.getItem('sverka-cache'),null);
  f.state.online=false;f.dom.window.dispatchEvent(new f.dom.window.Event('offline'));
  assert.match(bar.textContent,/Нет сети/);assert.match(bar.textContent,/копия.*не сохранена/i);
  assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.dom.window.close();}
});
test('При переполнении остаются прежняя копия и её настоящая дата; успешная запись снимает предупреждение',async()=>{
 const old={project:'sb-fixture-auth-token',me:{user_id:adm,role:'admin',active:true},reps:[],stores:[],orders:[],payouts:[],savedAt:'2026-11-19T10:00:00Z',lastSync:'2026-11-19T09:00:00Z'};
 let fail=true;
 const f=await fixture(base(),'/app.html',390,{cache:old,setup(w){denyCopyWrites(w,()=>fail);}});
 try{
  await f.until(()=>f.doc.querySelector('[data-pay]')&&/копия.*не обновлена/i.test(f.doc.querySelector('#offline')?.textContent));
  const bar=f.doc.querySelector('#offline');assert.ok(bar.classList.contains('show'));assert.match(bar.textContent,/копия.*не обновлена/i);assert.match(bar.textContent,/19\.11\.2026/);
  assert.deepEqual(JSON.parse(JSON.stringify(await f.copy())),{...old,access:[],repUsers:[],staff:[],unrec:null,open1c:null,dbMb:null});
  fail=false;f.dom.window.dispatchEvent(new f.dom.window.Event('online'));
  await f.until(()=>!bar.classList.contains('show'));
  assert.ok(!bar.classList.contains('show'));assert.ok(!/не обновлена/.test(bar.textContent));
  const saved=await f.copy();assert.equal(saved.payouts.length,3);assert.notEqual(saved.savedAt,old.savedAt);assert.equal(saved.me.user_id,adm);assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.dom.window.close();}
});
test('Предупреждение о копии не раскрывает дату другой учётки и исчезает после ручного выхода',async()=>{
 const f=await fixture(base(),'/app.html',390,{cache:{project:'another-project',me:{user_id:'another-user'},savedAt:'2001-02-03T10:00:00Z'},setup(w){denyCopyWrites(w,()=>true);}});
 try{
  await f.until(()=>f.doc.querySelector('[data-pay]')&&/копия.*не сохранена/i.test(f.doc.querySelector('#offline')?.textContent));const bar=f.doc.querySelector('#offline');assert.ok(bar.classList.contains('show'));assert.ok(!/2001|03\.02/.test(bar.textContent));
  f.click('#nav-more');f.click('#logout');await f.until(()=>!f.doc.querySelector('#login').classList.contains('hidden'));
  assert.ok(!bar.classList.contains('show'));assert.ok(!/Excel/.test(bar.textContent));assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
 }finally{f.dom.window.close();}
});
