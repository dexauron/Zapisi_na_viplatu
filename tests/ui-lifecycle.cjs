const {fixture,server,rep,adm}=require('./ui-payouts.cjs');
const assert=require('node:assert/strict');
const check={id:'life-check',title:'Исходная сверка',as_of:'2026-11-20',version:0,note:'',deleted_at:null};
const supplier={rep_id:rep,name:'Вымышленный поставщик',base:'-10.00',invoice_total:'10.00',residual_base:'0.00',required:1,unchecked:1,actual_invoices:'0.00',cash:'0.00',version:0,stale:false};
const invoice={id:'life-item',rep_id:rep,invoice_no:'LIFE-001',num:'LIFE-1C',doc_at:'2026-11-01T10:00:00',base_open:'10.00',invoice_amount:'10.00',actual:null,missing_cash:'0.00',version:0};
const events=[],writes=[];let f;
const json=data=>new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));try{
 f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{state:{accept:true},respond:async(url,init)=>{
 const rpc=url.pathname.split('/rpc/')[1],p=init.body?JSON.parse(init.body):{};
 if(rpc==='get_debt_check')return json(p.p_check?{check,suppliers:[supplier],items:p.p_rep?[invoice]:[]}:{checks:[check]});
 if(rpc==='debt_check_history')return json(events);
 if(rpc==='update_debt_check'){
  assert.equal(p.p_version,check.version);const before={...check};const action=p.p_deleted?'delete':check.deleted_at?'restore':'edit';
  Object.assign(check,{title:p.p_title,note:p.p_note,version:check.version+1,deleted_at:p.p_deleted?'2026-11-20T10:00:00Z':null});writes.push(p);
  events.unshift({actor_name:'Администратор теста',action,happened_at:'2026-11-20T10:00:00Z',details:{before,after:{...check}}});return json(check);
 }
 }});
 const {doc,click,until}=f,w=f.dom.window;
 const back=()=>click('.sheet:last-of-type [data-x=left]');
 await until(()=>doc.querySelector('#tabs [data-tab=sum]'));click('#tabs [data-tab=sum]');click('[data-one=factual]');await until(()=>doc.querySelector('[data-factual-check]'));click('[data-factual-check]');await until(()=>doc.querySelector('[data-factual-settings]'));
 click('[data-factual-rep]');await until(()=>doc.querySelector('[data-factual-item]'));click('[data-factual-item]');await until(()=>doc.querySelector('[data-factual-save]'));
 back();await until(()=>!doc.querySelector('[data-factual-save]')&&doc.querySelector('[data-factual-item]'));assert.ok(doc.querySelector('[data-factual-item]'),'Back returns one level to invoices');
 w.document.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await until(()=>!doc.querySelector('[data-factual-item]')&&doc.querySelector('[data-factual-settings]'));
 click('[data-factual-settings]');await until(()=>doc.querySelector('[data-check-title]'));doc.querySelector('[data-check-title]').value='Переименованная сверка';doc.querySelector('[data-check-note]').value='Проверенный комментарий';click('[data-check-save]');
 await until(()=>writes.length===1&&!doc.querySelector('[data-check-title]'));assert.equal(check.title,'Переименованная сверка');
 click('[data-factual-settings]');await until(()=>doc.querySelector('[data-check-delete]'));click('[data-check-delete]');await until(()=>doc.querySelector('[data-factual-deleted]')&&!doc.querySelector('[data-check-delete]'));
 assert.ok(check.deleted_at);assert.equal(doc.querySelector('[data-factual-check]'),null,'Deleted check hidden from active list');
 const toggle=doc.querySelector('[data-factual-deleted]');toggle.checked=true;toggle.dispatchEvent(new w.Event('change',{bubbles:true}));await until(()=>doc.querySelector('[data-factual-check]'));
 click('[data-factual-check]');await until(()=>doc.querySelector('[data-factual-settings]'));assert.equal(doc.querySelector('[data-factual-export]').disabled,true);
 click('[data-factual-settings]');await until(()=>doc.querySelector('[data-check-delete]'));assert.match(doc.querySelector('[data-check-delete]').textContent,/Восстановить/);click('[data-check-delete]');await until(()=>!doc.querySelector('[data-check-delete]')&&check.deleted_at===null);
 click('[data-factual-audit]');await until(()=>doc.querySelector('.sheet:last-of-type').textContent.includes('История сверки')&&doc.querySelector('.sheet:last-of-type details'));
 assert.match(doc.querySelector('.sheet:last-of-type').textContent,/Удаление сверки/);assert.match(doc.querySelector('.sheet:last-of-type').textContent,/Восстановление сверки/);assert.match(doc.querySelector('.sheet:last-of-type').textContent,/Переименованная сверка/);
 w.history.back();await until(()=>doc.querySelector('.sheet:last-of-type h3')?.textContent==='Фактические долги'&&doc.querySelector('[data-factual-settings]'));
 assert.ok(doc.querySelector('[data-factual-settings]'),'Browser Back returns to suppliers');assert.equal(writes.length,3);assert.equal(f.state.calls,0);assert.equal(f.errors.length,0,f.errors.join('; '));
 console.log('ok: rename, soft delete, restore, visible audit, one-level Back, Escape and browser Back');
 }finally{f?.dom.window.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1});
