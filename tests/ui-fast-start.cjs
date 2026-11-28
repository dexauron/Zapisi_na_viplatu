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
 resolveBootstrap(json(data));await f.until(()=>!f.doc.querySelector('#nav').classList.contains('hidden')&&f.doc.querySelector('#page').textContent.includes('Свежий профиль'));
 assert.ok(!f.doc.querySelector('#offline').textContent.includes('Показаны сохранённые'));assert.equal(f.errors.length,0,f.errors.join('; '));f.dom.window.close();
 }
 console.log('ok: own cache renders before delayed bootstrap, then refreshes; another account cache rejected');
}finally{for(const w of windows)w.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1});
