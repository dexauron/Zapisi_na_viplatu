// Сохранённый вход: обрыв связи при открытии и восстановление без ввода пароля.
'use strict';
const {fixture,server}=require('./ui-payouts.cjs'),assert=require('node:assert/strict');
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const windows=[];
 try{
  for(const offline of [false,true]){
   let failing=true;
   const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{state:{online:!offline},respond:async url=>{
    if(url.pathname.endsWith('/rpc/app_bootstrap')&&failing)throw TypeError('Failed to fetch');
   }});windows.push(f.dom.window);
   await f.until(()=>!f.doc.querySelector('#boot-error').hidden);
   assert.match(f.doc.querySelector('#boot-error').textContent,/Вход сохранён/);
   assert.ok(f.doc.querySelector('#login').classList.contains('hidden'),'Сбой связи не открывает форму пароля');
   assert.ok(f.dom.window.localStorage.getItem('sb-fixture-auth-token'),'Запомненный вход сохранён');
   failing=false;f.state.online=true;f.dom.window.dispatchEvent(new f.dom.window.Event('online'));
   await f.until(()=>!f.doc.querySelector('#nav').classList.contains('hidden'));
   assert.ok(f.doc.querySelector('#login').classList.contains('hidden'));assert.ok(f.doc.querySelector('#boot-error').hidden);
   f.click('#nav-more');f.click('#logout');await f.until(()=>!f.doc.querySelector('#login').classList.contains('hidden'));
   assert.equal(f.dom.window.localStorage.getItem('sb-fixture-auth-token'),null);
   f.dom.window.dispatchEvent(new f.dom.window.Event('online'));await new Promise(r=>setImmediate(r));
   assert.ok(!f.doc.querySelector('#login').classList.contains('hidden'),'Ручной выход не отменяется восстановлением сети');
   assert.equal(f.errors.length,0,f.errors.join('; '));f.dom.window.close();
  }
  console.log('Session DOM PASS: вход сохранён при старте без сети и сбое чтения, возврат сети без пароля, ручной выход');
 }finally{windows.forEach(w=>w.close());server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
