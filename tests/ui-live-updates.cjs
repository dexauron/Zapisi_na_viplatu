// Реальные страницы, вымышленные ответы: новые записи появляются без перезагрузки.
'use strict';
const {fixture,server,rep,ids}=require('./ui-payouts.cjs'),assert=require('node:assert/strict');
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));const windows=[];try{for(const target of ['/index.html#fixture-token','/list.html#fixture-token']){
 let fresh=false;
 const f=await fixture('http://127.0.0.1:'+server.address().port,target,390,{respond:async url=>{
  const shared=url.pathname.endsWith('/get_payout_schedule'),personal=url.pathname.endsWith('/get_rep_data');if(!shared&&!personal)return;
  const rows=[{id:ids[0],rep_id:rep,rep:'Проверка обновлений',company:'Тестовая компания',invoice_no:fresh?'NEW-2026':'OLD-2026',date:'2026-11-20',payout_date:'2026-11-20',amount:fresh?250:100,status:'to_pay',store:'Тестовый магазин'}];
  return new Response(JSON.stringify(shared?rows:{rep:{id:rep,full_name:'Проверка обновлений',company:'Тестовая компания'},orders:[],payouts:rows,docs:[],debt:0}),{headers:{'Content-Type':'application/json'}});
 }});windows.push(f.dom.window);await f.until(()=>f.doc.querySelector('#q'));if(target.startsWith('/index')){f.doc.querySelector('[data-t=payouts]').click();await f.until(()=>f.doc.body.textContent.includes('OLD-2026'));}
 if(target.startsWith('/list'))f.doc.querySelector('#schedule-all').click();
 fresh=true;f.dom.window.dispatchEvent(new f.dom.window.Event('focus'));await f.until(()=>f.doc.body.textContent.includes('NEW-2026'));
 assert.equal(f.doc.querySelector('#q').value,'');assert.equal(f.errors.length,0);assert.equal(f.state.calls,0);
 }console.log('Live updates DOM PASS: representative and shared schedule, no reload, no financial writes');}finally{windows.forEach(w=>w.close());server.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
