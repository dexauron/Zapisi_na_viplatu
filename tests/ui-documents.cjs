// Все накладные, поиск за первой тысячей и повтор чтения истории. Данные вымышлены.
'use strict';
const {fixture,server,rep}=require('./ui-payouts.cjs'),assert=require('node:assert/strict');
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let f;
 try{
  const rows=Array.from({length:1501},(_,i)=>({id:'cccccccc-cccc-4ccc-8ccc-'+String(i+1).padStart(12,'0'),rep_id:rep,kind:'in',title:'Приходная накладная',num:String(i).padStart(9,'0'),in_no:'ARCHIVE-'+i,doc_at:'2026-11-20T10:00:00',inc:'1000.01',dec:'0.00',open_amount:'0.00',deleted:false,kontr:'Вымышленный поставщик'}));
  let documentReads=0,historyReads=0;
  const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
  f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{respond:async url=>{
   if(url.pathname==='/rest/v1/docs'){documentReads++;if(documentReads===1)return json({message:'Нет связи с документами'},500);const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||1000);return json(rows.slice(offset,offset+limit));}
   if(url.pathname.endsWith('/rpc/rep_history')){historyReads++;if(historyReads===1)return json({message:'Временная ошибка чтения'},500);return json({orders:[],payouts:[],debt:0,docs:rows.map(d=>({...d,at:d.doc_at,open:d.open_amount}))});}
   if(url.pathname.endsWith('/rpc/summary_stats'))return json({open:{n:0,sum:0},aging:{},months:[]});
  }});
  await f.until(()=>f.doc.querySelector('#tabs [data-tab=sum]'));f.click('#tabs [data-tab=sum]');f.click('[data-one=all-docs]');
  await f.until(()=>f.doc.querySelector('[data-archive-retry]'));assert.ok(f.doc.querySelector('[data-archive-list]').textContent.includes('Нет связи'));
  f.click('[data-archive-retry]');await f.until(()=>f.doc.querySelector('[data-archive-list] [data-archive-doc]'));
  assert.ok(f.doc.querySelector('[data-archive-list] [role=status]').textContent.includes('1501'));assert.equal(documentReads,3);
  const query=f.doc.querySelector('[data-archive-query]');query.value='ARCHIVE-1500';query.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
  await f.until(()=>f.doc.querySelectorAll('[data-archive-doc]').length===1);assert.ok(f.doc.querySelector('[data-archive-doc]').textContent.includes('ARCHIVE-1500'));
  f.click('[data-archive-doc]');await f.until(()=>f.doc.querySelector('[data-doc-retry]'));assert.ok(!f.doc.querySelector('#rtab').textContent.includes('Документов 1С нет'));
  f.click('[data-doc-retry]');await f.until(()=>f.doc.querySelector('[data-doc-query]')&&f.doc.querySelectorAll('[data-doc]').length===1);
  assert.equal(historyReads,2);assert.equal(f.doc.querySelector('[data-doc-query]').value,'ARCHIVE-1500');assert.ok(f.doc.querySelector('[data-doc]').textContent.includes('оплачено'));assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
  const host=f.doc.createElement('div');f.doc.body.append(host);let metaReads=0;const models=Array.from({length:4000},(_,i)=>({id:String(i),supplierId:String(i),supplier:'Поставщик '+i,company:'Компания '+i,date:'2026-11-20',amount:1}));
  f.dom.window.App.lists.mount(host,{key:'stress.documents',rows:models,meta:r=>{metaReads++;return r;},renderRow:r=>'<button data-stress-row>'+r.id+'</button>'});
  assert.equal(host.querySelectorAll('[data-list-toggle]').length,40);assert.ok(host.querySelectorAll('[data-stress-row]').length<=400);assert.equal(metaReads,4000);
  let exported;f.dom.window.App.toExcel=(name,head,rows)=>exported=rows;host.querySelector('[data-list-select-mode]').click();const select=host.querySelector('[data-select-page]');select.checked=true;select.dispatchEvent(new f.dom.window.Event('change',{bubbles:true}));host.querySelector('[data-export]').click();assert.equal(exported.length,4000);
  console.log('Documents DOM PASS: 1501 documents, paid invoice search, retry without false empty state, 4000 supplier groups, complete export, zero financial writes');
 }finally{f?.dom.window.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
