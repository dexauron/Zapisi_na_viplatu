// Изолированные формы и шифрование на вымышленных данных.
'use strict';
const assert=require('node:assert/strict'),{indexedDB}=require('fake-indexeddb'),{webcrypto}=require('node:crypto');
const {fixture,server,adm,rep}=require('./ui-payouts.cjs');
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const windows=[];
 try{
  const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{orders:[{id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',rep_id:rep,amount:100,status:'ordered',order_date:'2026-11-20',expected_date:'2026-11-21',created_at:'2026-11-20T00:00:00',updated_at:'2026-11-20T00:00:00'}],setup(w){Object.defineProperty(w,'crypto',{value:webcrypto});Object.assign(w,{indexedDB});}});windows.push(f.dom.window);const w=f.dom.window;
  await f.until(()=>f.doc.querySelector('#tabs [data-tab=payouts]'));const A=w.App;
  const create=()=>A.sheet({title:'Тестовая форма',draftKey:'test',right:{label:'Сохранить',onClick(){}},body:'<label class="field"><input name="test-name"></label><button data-end>Конец</button>'});
  let api=create(),input=api.body.querySelector('input');input.value='Тестовый черновик';input.dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(api.isDirty(),true);api.goBack();assert.ok(api.el.querySelector('[role=alertdialog]'));assert.equal(api.closed,false);
  api.el.querySelector('[data-choice=stay]').click();assert.equal(api.body.inert,false);api.goBack();api.el.querySelector('[data-choice=draft]').click();await f.until(()=>api.closed);
  assert.equal((await A.privateStore.get('draft:test')).fields[0].value,'Тестовый черновик');
  api=create();await f.until(()=>api.body.querySelector('[data-restore]'));api.body.querySelector('[data-restore]').click();assert.equal(api.body.querySelector('input').value,'Тестовый черновик');
  api.goBack();api.el.querySelector('[data-choice=discard]').click();await f.until(()=>api.closed);assert.equal(await A.privateStore.get('draft:test'),null);
  const database=await new Promise((resolve,reject)=>{const r=indexedDB.open('sverka-private-ui');r.onsuccess=()=>resolve(r.result);r.onerror=reject;});
  await A.privateStore.set('proof',{value:'НЕ ОТКРЫТЫЙ ТЕКСТ'});const records=await new Promise(resolve=>{const r=database.transaction('items').objectStore('items').getAll();r.onsuccess=()=>resolve(r.result);});assert.ok(records.some(r=>r.data instanceof ArrayBuffer));assert.ok(!JSON.stringify(records).includes('НЕ ОТКРЫТЫЙ ТЕКСТ'));
  const authKey=A.sb.auth.storageKey,original=w.localStorage.getItem(authKey);w.localStorage.setItem(authKey,JSON.stringify({user:{id:'22222222-2222-4222-8222-222222222222'}}));assert.equal(await A.privateStore.get('proof'),null);w.localStorage.setItem(authKey,original);assert.equal((await A.privateStore.get('proof')).value,'НЕ ОТКРЫТЫЙ ТЕКСТ');
  api=A.sheet({title:'Пароль',right:{label:'Сохранить',onClick(){}},body:'<input name="password" type="password">'});api.body.querySelector('input').value='fixture-only';api.body.querySelector('input').dispatchEvent(new w.Event('input',{bubbles:true}));assert.ok(api.isDirty());api.goBack();assert.equal(api.el.querySelector('[data-choice=draft]'),null);api.el.querySelector('[data-choice=discard]').click();await f.until(()=>api.closed);assert.equal(await A.privateStore.get('draft:Пароль'),null);
  api=create();api.busy(true);assert.equal(api.el.querySelector('[data-x=left]').disabled,false);api.goBack();assert.equal(api.closed,true);api.close();await new Promise(r=>setTimeout(r,20));assert.equal(await A.privateStore.get('draft:test'),null);assert.equal(f.doc.querySelector('main')?.inert||false,false);
  f.click('#tabs [data-tab=payouts]');f.click('[data-mode]');assert.ok(f.doc.querySelector('.work-table'));f.click('[data-select-page]');assert.ok(f.doc.querySelector('[data-export]'));f.click('[data-registry]');assert.ok(f.doc.body.textContent.includes('не меняет статусы'));assert.equal(f.state.calls,0);
  A.mountImportDiff(api.body,[{status:'changed',title:'<img src=x>',num:'001',changes:[{field:'Сумма',before:100,after:200}]}]);assert.equal(api.body.querySelector('img'),null);
  A.workbench.openRecord({entity:'orders',id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'});assert.ok(A.activeSheet().body.textContent.includes('100,00'));const conflict=A.activeSheet();A.conflictPanel(conflict,{attempted:{amount:120},latest:{amount:150,updated_at:'new-version'}});assert.ok(conflict.body.textContent.includes('150'));conflict.body.querySelector('[data-accept-version]').click();assert.equal(conflict.expectedUpdatedAt,'new-version');assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);database.close();console.log('Premium DOM PASS: drafts, encryption, account isolation, secret exclusion, close guards, busy, tables, registry, escaping');
 }finally{windows.forEach(w=>w.close());server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
