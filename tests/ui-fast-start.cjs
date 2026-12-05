const {fixture,server,adm}=require('./ui-payouts.cjs');
const assert=require('node:assert/strict');
const json=data=>new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
const state=(owner,name)=>({project:'sb-fixture-auth-token',me:{user_id:owner,role:'admin',active:true,full_name:name},reps:[],stores:[],orders:[],payouts:[],staff:[],access:[],repUsers:[],unrec:{n:0,sum:0},open1c:{n:0,sum:0}});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const windows=[];
try{for(const own of [true,false]){
 let resolveBootstrap;const pending=new Promise(r=>resolveBootstrap=r);let started=false;
 const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{cache:state(own?adm:'99999999-9999-4999-8999-999999999999','Сохранённый профиль'),respond:async(url)=>{
 if(url.pathname.endsWith('/rpc/app_bootstrap')){started=true;return await pending;}
 }});windows.push(f.dom.window);
 await f.until(()=>started);
 if(own){await f.until(()=>!f.doc.querySelector('#nav').classList.contains('hidden'));assert.match(f.doc.querySelector('#offline').textContent,/сохранённые данные/);}
 else{assert.ok(f.doc.querySelector('#nav').classList.contains('hidden'),'Another account cache must not open the app');assert.ok(!f.doc.querySelector('#page').textContent.includes('Сохранённый профиль'));}
 const data=state(adm,'Свежий профиль');data.rep_users=[];
 resolveBootstrap(json(data));await f.until(()=>!f.doc.querySelector('#nav').classList.contains('hidden')&&f.doc.querySelector('#profile-name').textContent.includes('Свежий профиль'));
 assert.ok(!f.doc.querySelector('#offline').textContent.includes('Показаны сохранённые'));assert.equal(f.errors.length,0,f.errors.join('; '));f.dom.window.close();
 }
 let failing=true,calls=0;
 const retry=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{cache:state(adm,'Сохранённый профиль'),setup:w=>{w.document.addEventListener('load',e=>{if(e.target.tagName==='SCRIPT'&&e.target.src.includes('/assets/live-updates.js')){const watch=w.App.watchUpdates;w.App.watchUpdates=options=>{w.refreshProbe=options;return watch(options);};}},true);},respond:async url=>{
 if(url.pathname.endsWith('/rpc/app_bootstrap')){calls++;if(failing)throw TypeError('Failed to fetch');const fresh=state(adm,'Обновлённый профиль');fresh.rep_users=[];return json(fresh);}
 }});windows.push(retry.dom.window);
 await retry.until(()=>calls>0&&!retry.doc.querySelector('#nav').classList.contains('hidden'));
 await new Promise(r=>setTimeout(r,50));
 const notices=[];retry.dom.window.App.toast=m=>notices.push(m);
 retry.doc.querySelector('#offline').click();await retry.until(()=>calls>=2);await new Promise(r=>setTimeout(r,50));
 assert.ok(!notices.includes('Обновлено'),'Кэш после ошибки не означает успешное обновление');
 failing=false;retry.doc.querySelector('#offline').click();
 await retry.until(()=>retry.doc.querySelector('#profile-name').textContent.includes('Обновлённый профиль'));
 assert.ok(!retry.doc.querySelector('#offline').classList.contains('show'));assert.equal(retry.errors.length,0);
 Object.defineProperty(retry.doc,'hidden',{configurable:true,value:true});assert.equal(await retry.dom.window.refreshProbe.apply(),false,'Скрытая вкладка не подтверждает неприменённое обновление');retry.dom.window.close();
 console.log('ok: own cache, archive isolation, failed refresh is not success, retry from stale-data banner');
}finally{for(const w of windows)w.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1});
