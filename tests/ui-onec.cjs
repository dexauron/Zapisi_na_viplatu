// Ошибка чтения и повторная загрузка 1С на настоящей странице, без рабочих данных.
'use strict';
const {fixture,server,rep}=require('./ui-payouts.cjs'),assert=require('node:assert/strict');
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const windows=[];
 try{
  for(const width of [390,1280]){
   let reads=0;
   const f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',width,{respond:async url=>{
    const rpc=url.pathname.split('/rpc/')[1];
    if(rpc==='summary_stats'){
     reads++;
     if(reads===1)return new Response(JSON.stringify({code:'LOCAL_READ_FAILED',message:'Не удалось прочитать данные'}),{status:500,headers:{'Content-Type':'application/json'}});
     return new Response(JSON.stringify({open:{n:1,sum:123.45},aging:{},months:[]}),{headers:{'Content-Type':'application/json'}});
    }
    if(rpc==='open_invoices')return new Response(JSON.stringify([{id:'fixture-invoice',rep_id:rep,in_no:'QA-ONEC',num:'TEST',at:'2026-11-20T07:00:00Z',inc:123.45,open:123.45,rec:false}]),{headers:{'Content-Type':'application/json'}});
    if(rpc==='docs_stats')return new Response(JSON.stringify({in:{n:1,sum:123.45}}),{headers:{'Content-Type':'application/json'}});
   }});windows.push(f.dom.window);
   await f.until(()=>f.doc.querySelector('#tabs [data-tab=sum]'));f.click('#tabs [data-tab=sum]');
   await f.until(()=>f.doc.querySelector('#one-list').textContent.includes('Не удалось'));
   assert.ok(f.doc.querySelector('#one-list [data-one=retry]'),'После ошибки доступен повтор без выхода');
   f.click('#one-list [data-one=retry]');
   await f.until(()=>f.doc.querySelector('#one-top').textContent.includes('123,45')&&f.doc.querySelector('#one-per')?.textContent.includes('123,45')&&f.doc.querySelector('#one-list [data-v=docs]'));
   f.click('#one-list [data-v=docs]');assert.ok(f.doc.querySelector('#one-list').textContent.includes('QA-ONEC'));
   assert.equal(reads,2);assert.equal(f.state.calls,0);assert.equal(f.errors.length,0,f.errors.join('; '));
   f.dom.window.close();
  }
  console.log('1C DOM PASS: ошибка и повтор, сводка, период и накладные; телефон и компьютер, без денежных изменений');
 }finally{windows.forEach(w=>w.close());server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
