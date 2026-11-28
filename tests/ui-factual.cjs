const {fixture,server}=require('./ui-payouts.cjs');
const assert=require('node:assert/strict');
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));let f;
try{f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{respond:async(url)=>{
if(url.pathname.endsWith('/rpc/get_debt_check'))return new Response(JSON.stringify({checks:[{id:'test-check',title:'Тестовая сверка',as_of:'2026-11-20'}]}),{status:200,headers:{'Content-Type':'application/json'}});
}});
await f.until(()=>f.doc.querySelector('#tabs [data-tab=sum]'));f.click('#tabs [data-tab=sum]');f.click('[data-one=factual]');await f.until(()=>f.doc.querySelector('[data-factual-check]'));
assert.match(f.doc.querySelector('.sheet-body').textContent,/Тестовая сверка/);assert.equal(f.errors.length,0,f.errors.join('; '));console.log('ok: factual screen opens and saved checks are listed');
}finally{f?.dom.window.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1});
