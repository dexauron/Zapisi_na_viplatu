'use strict';
const {fixture,server,rep}=require('./ui-payouts.cjs'),assert=require('node:assert/strict');
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));let f;try{
 const pays=Array.from({length:501},(_,i)=>({id:'aaaaaaaa-aaaa-4aaa-8aaa-'+String(i+1).padStart(12,'0'),rep_id:rep,amount:10.01,status:'to_pay',payout_date:'2026-11-20',invoice_no:'GROUP-'+i,reserved_amount:0}));
 f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{pays,setup:w=>{Object.defineProperty(w,'crypto',{value:require('node:crypto').webcrypto});w.indexedDB=require('fake-indexeddb').indexedDB;}});
 const {doc,click,until}=f,w=f.dom.window;await until(()=>doc.querySelector('#tabs [data-tab=payouts]'));click('#tabs [data-tab=payouts]');await until(()=>doc.querySelector('[data-list-toggle]'));
 assert.equal(doc.querySelectorAll('[data-pay]').length,100,'Closed/lazy lists avoid rendering all 501 records');
 const header=doc.querySelector('[data-list-toggle]');header.focus();header.click();assert.equal(doc.querySelector('[data-list-toggle]').getAttribute('aria-expanded'),'false');assert.equal(doc.activeElement,doc.querySelector('[data-list-toggle]'),'Keyboard focus survives repaint');assert.ok(doc.querySelector('.list-group-head').textContent.includes('5 015,01'));
 click('[data-list-expand]');click('[data-list-select-mode]');const select=doc.querySelector('[data-list-group-select]');select.checked=true;select.dispatchEvent(new w.Event('change',{bubbles:true}));let exported;w.App.toExcel=(name,head,rows)=>exported=rows;click('[data-export]');assert.equal(exported.length,501,'Group export includes every matched model, including unrendered rows');assert.equal(f.state.calls,0,'Selection does not mark money issued');
 click('[data-list-collapse]');const q=doc.querySelector('#q');q.value='GROUP-500';q.dispatchEvent(new w.Event('input',{bubbles:true}));await until(()=>doc.querySelectorAll('[data-pay]').length===1);assert.equal(doc.querySelector('[data-list-toggle]').getAttribute('aria-expanded'),'true','Search reveals matching groups');assert.equal(f.errors.length,0,f.errors.join('; '));
 console.log('List workspace DOM PASS: 501-row selection/export, lazy rendering, collapsed totals, keyboard focus, search reveal, zero financial writes');
 }finally{f?.dom.window.close();server.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
