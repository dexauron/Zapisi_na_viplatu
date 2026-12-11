// Сбой статических файлов не оставляет аварийную страницу с вечным ожиданием.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {fixture,server,adm}=require('./ui-payouts.cjs');
const serve=server.listeners('request')[0];
for(const missing of ['recovery.js','services/recovery.js'])test('Аварийная страница объясняет отказ модуля '+missing+' и предлагает повтор',async()=>{
 const preview=http.createServer((req,res)=>{if(new URL(req.url,'http://fixture.invalid').pathname==='/assets/'+missing){res.writeHead(503);return res.end();}return serve(req,res);});
 await new Promise(resolve=>preview.listen(0,'127.0.0.1',resolve));let f;
 try{
  f=await fixture('http://127.0.0.1:'+preview.address().port,'/recovery.html',390,{cache:{project:'sb-fixture-auth-token',me:{user_id:adm,role:'admin',active:true},reps:[],stores:[],orders:[],payouts:[]}});
  await f.until(()=>f.doc.readyState==='complete');assert.match(f.doc.querySelector('#recovery-status').textContent,/Не удалось загрузить/);
  const retry=f.doc.querySelector('#recovery-retry');assert.ok(retry&&!retry.hidden);assert.equal(retry.getAttribute('href'),'recovery.html');assert.ok(f.doc.querySelector('#recovery-download').disabled);assert.equal(f.state.calls,0);assert.ok(f.dom.window.localStorage.getItem('sverka-cache'),'Ошибка не удаляет копию');
 }finally{f?.dom.window.close();await new Promise(resolve=>preview.close(resolve));}
});
