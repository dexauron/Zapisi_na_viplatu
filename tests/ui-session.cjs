// Сохранённый вход: обрыв связи при открытии и восстановление без ввода пароля.
'use strict';
const {fixture,server}=require('./ui-payouts.cjs'),assert=require('node:assert/strict');
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const windows=[];
 try{
  for(const offline of [false,true]){
   let failing=true;
   const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{state:{online:!offline},setup:w=>{w.document.addEventListener('load',event=>{if(event.target.tagName==='SCRIPT'&&event.target.src.includes('/assets/live-updates.js')){const watch=w.App.watchUpdates;w.App.watchUpdates=options=>(w.recoveryWatcher=watch(options));}},true);},respond:async url=>{
    if(url.pathname.endsWith('/rpc/app_bootstrap')&&failing)throw TypeError('Failed to fetch');
   }});windows.push(f.dom.window);
   await f.until(()=>!f.doc.querySelector('#boot-error').hidden);
   assert.match(f.doc.querySelector('#boot-error').textContent,/Вход сохранён/);
   assert.ok(f.doc.querySelector('#login').classList.contains('hidden'),'Сбой связи не открывает форму пароля');
   assert.ok(f.dom.window.localStorage.getItem('sb-fixture-auth-token'),'Запомненный вход сохранён');
   failing=false;f.state.online=true;
   if(offline)f.dom.window.dispatchEvent(new f.dom.window.Event('online'));
   else{await new Promise(resolve=>setImmediate(resolve));await f.dom.window.recoveryWatcher.tick(true);}
   await f.until(()=>!f.doc.querySelector('#nav').classList.contains('hidden'));
   assert.ok(f.doc.querySelector('#login').classList.contains('hidden'));assert.ok(f.doc.querySelector('#boot-error').hidden);
   f.click('#nav-more');f.click('#logout');await f.until(()=>!f.doc.querySelector('#login').classList.contains('hidden'));
   assert.equal(f.dom.window.localStorage.getItem('sb-fixture-auth-token'),null);
   f.dom.window.dispatchEvent(new f.dom.window.Event('online'));await new Promise(r=>setImmediate(r));
   assert.ok(!f.doc.querySelector('#login').classList.contains('hidden'),'Ручной выход не отменяется восстановлением сети');
   assert.equal(f.errors.length,0,f.errors.join('; '));f.dom.window.close();
  }
  // Служебный HTTP 401 при чтении GitHub не равен отзыву учётной записи.
  // Проверяем случай, когда браузер не смог сохранить локальную копию данных.
  const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390);windows.push(f.dom.window);
  await f.until(()=>!f.doc.querySelector('#nav').classList.contains('hidden'));
  await f.dom.window.App.localCopy.remove('copy',JSON.parse(f.dom.window.localStorage.getItem('sb-fixture-auth-token')).user.id);
  const sb=f.dom.window.App.sb,original=sb.rpc.bind(sb);let requested=false;
  sb.rpc=(name,...args)=>name==='app_bootstrap'?{abortSignal:async()=>{requested=true;return {data:null,status:401,error:{code:'GITHUB_401',retryable:true,message:'Нет связи с хранилищем'}};}}:original(name,...args);
  f.dom.window.dispatchEvent(new f.dom.window.Event('online'));
  await f.until(()=>requested&&(!f.doc.querySelector('#login').classList.contains('hidden')||f.doc.querySelector('#offline')?.classList.contains('show')));
  assert.ok(f.doc.querySelector('#login').classList.contains('hidden'),'Служебная ошибка чтения не завершает вход');
  assert.ok(f.dom.window.localStorage.getItem('sb-fixture-auth-token'),'Запомненный вход сохранён без кэша');
  assert.match(f.doc.querySelector('#offline').textContent,/сохранённые данные/);
  sb.rpc=original;f.dom.window.dispatchEvent(new f.dom.window.Event('online'));
  await f.until(()=>!f.doc.querySelector('#offline').classList.contains('show'));
  assert.equal(f.errors.length,0,f.errors.join('; '));
  console.log('Session DOM PASS: вход сохранён при старте без сети и сбое чтения, возврат сети без пароля, ручной выход');
 }finally{windows.forEach(w=>w.close());server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
