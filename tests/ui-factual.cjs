const {fixture,server,rep}=require('./ui-payouts.cjs');
const assert=require('node:assert/strict');
const check={id:'test-check',title:'Тестовая сверка',as_of:'2026-11-20'};
const s={rep_id:rep,name:'Вымышленный поставщик',company:'ИП Пример',phone:'',base:'-1000.00',invoice_total:'1000.00',residual_base:'0.00',residual_actual:null,required:1,unchecked:1,reviewed:0,actual_invoices:'0.00',cash:'0.00',confirmed_at:null,version:0,stale:false};
const item={id:'test-item',rep_id:rep,source_doc_id:'source-test',invoice_no:'TEST-0123',num:'TEST-1C',doc_at:'2026-11-01T10:00:00',base_open:'1000.00',invoice_amount:'1000.00',actual:null,missing_cash:'0.00',paid_on:null,reason:null,version:0};
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));let f;let exported;const writes=[];
try{f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{setup:w=>Object.defineProperty(w,'crypto',{value:require('node:crypto').webcrypto}),respond:async(url,init)=>{
if(url.pathname.endsWith('/debt_check_items'))return new Response(JSON.stringify([item]),{status:200,headers:{'Content-Type':'application/json'}});
const rpc=url.pathname.split('/rpc/')[1];const p=init.body?JSON.parse(init.body):{};let data;
if(rpc==='get_debt_check')data=p.p_check?{check,suppliers:[s],items:p.p_rep?[item]:[]}:{checks:[check]};
if(rpc==='review_debt_item'){writes.push(p);assert.equal(p.p_version,item.version);Object.assign(item,{actual:p.p_actual,missing_cash:p.p_cash,paid_on:p.p_paid_on,reason:p.p_reason,version:item.version+1});Object.assign(s,{unchecked:p.p_actual===null?1:0,actual_invoices:p.p_actual||'0.00',cash:p.p_cash,confirmed_at:null,version:s.version+1});data=item;}
if(rpc==='confirm_debt_supplier'){assert.equal(p.p_version,s.version);Object.assign(s,{confirmed_at:'2026-11-20',residual_actual:p.p_residual,actual_balance:'-300.00',adjustment:'100.00',version:s.version+1});data=null;}
if(rpc==='export_debt_check')data={check,suppliers:[s],cash_items:[{...item,amount:item.missing_cash}]};
if(data!==undefined)return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
}});
const {doc,click,until}=f;
const set=(selector,value)=>{doc.querySelector(selector).value=value;};
await until(()=>doc.querySelector('#tabs [data-tab=sum]'));click('#tabs [data-tab=sum]');click('[data-one=factual]');await until(()=>doc.querySelector('[data-factual-check]'));click('[data-factual-check]');await until(()=>doc.querySelector('[data-factual-rep]'));doc.querySelector('[data-factual-search]').value='TEST-0123';doc.querySelector('[data-factual-search]').dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));await until(()=>doc.querySelector('[data-search-invoice]'));click('[data-search-invoice]');await until(()=>doc.querySelector('[data-factual-item]'));
assert.equal(doc.querySelector('[data-factual-tick]').checked,false);click('[data-factual-next]');await until(()=>doc.querySelector('[data-factual-save-next]'));click('[data-factual-skip]');await until(()=>doc.querySelector('[data-factual-item]'));assert.equal(item.actual,null);assert.equal(writes.length,0,'Skipping does not review or change debt');
click('[data-factual-confirm]');assert.equal(s.confirmed_at,null);
click('[data-factual-item]');await until(()=>doc.querySelector('[data-factual-save]'));
set('[data-factual-actual]','300,00');set('[data-factual-cash]','600,00');set('[data-factual-paid]','2026-11-19');set('[data-factual-reason]','600 ранее выдали наличными; 100 возврат');click('[data-factual-save]');await until(()=>writes.length===1&&doc.querySelector('[data-factual-tick]'));
assert.equal(writes[0].p_actual,'300.00');assert.equal(writes[0].p_cash,'600.00');assert.equal(item.actual,'300.00');assert.equal(doc.querySelector('[data-factual-tick]').checked,true);
click('[data-factual-confirm]');await until(()=>doc.querySelector('[data-factual-finish]'));click('[data-factual-finish]');assert.equal(s.confirmed_at,null);
doc.querySelector('[data-factual-verified]').checked=true;click('[data-factual-finish]');await until(()=>s.confirmed_at&&doc.querySelector('[data-factual-back]'));
click('[data-factual-back]');await until(()=>doc.querySelector('[data-factual-export]'));
f.dom.window.App.toExcel=async(name,sheets)=>{exported={name,sheets};};click('[data-factual-export]');await until(()=>exported);
assert.equal(exported.sheets[0].rows[0][6],100);assert.equal(exported.sheets[0].rows[0][7],-300);assert.equal(exported.sheets[1].rows[0][4],600);assert.equal(exported.sheets[1].rows[0][5],'2026-11-19');
const steps=exported.sheets.find(x=>x.name==='План ввода в 1С').rows;assert.equal(steps.length,2);assert.equal(steps[0][1],'РКО');assert.equal(steps[0][6],600);assert.equal(steps[1][6],100);
click('[data-factual-plan]');await until(()=>doc.querySelector('.sheet:last-of-type h3')?.textContent==='План ручного ввода в 1С');assert.ok(doc.body.textContent.includes('Повторно деньги не выдавать'));
assert.equal(f.state.calls,0,'No actual payout commands');assert.equal(f.errors.length,0,f.errors.join('; '));console.log('ok: factual review, missing RKO, confirmation and separate Excel plans; no payouts');
}finally{f?.dom.window.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1});
