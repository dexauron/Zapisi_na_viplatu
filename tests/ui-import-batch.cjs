// Реальное окно Excel: новый пакетный путь и продолжение после закрытия панели.
'use strict';
const {fixture,server}=require('./ui-payouts.cjs'),assert=require('node:assert/strict'),Doc1C=require('../assets/import1c.js');
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let f;
 try{
  let legacyWrites=0,prepared=0,continued=0,release,job,input;
  f=await fixture('http://127.0.0.1:'+server.address().port,'/app.html',390,{respond:async url=>{if(/\/rpc\/(import_docs|finish_import|reconcile)$/.test(url.pathname))legacyWrites++;}});
  const {doc,until,click}=f,w=f.dom.window;await until(()=>doc.querySelector('#tabs [data-tab=sum]'));click('#tabs [data-tab=sum]');
  const parsed=Doc1C.parse([['Тип объекта: Документ','Имя объекта: Приходная накладная'],['Приходная накладная','Контрагент','Сумма'],...Array.from({length:3501},(_,i)=>['Приходная накладная UI-BATCH-'+i+' от 20.11.2026 10:00','Тестовый торговый',100.01]),['Приходная накладная UI-BATCH-BLANK от 20.11.2026 10:00','Тестовый торговый',null]]);
  w.Worker=class{postMessage(){w.setTimeout(()=>this.onmessage({data:{parsed:JSON.parse(JSON.stringify(parsed))}}),0);}terminate(){}};
  const finish={deleted:0,reps:[],orders:0,payouts_linked:0,payouts_reserved:0},done={status:'completed',rows:3501,next:1,operations:[{groups:[{rows:parsed.rows}]}],results:[{added:3501,updated:0,same:0,finish}],files:[{name:'fixture.xls'}]};
  w.App.sb.pendingImport=async()=>job?.status==='pending'?{...job,total:1}:null;
  w.App.sb.importDocuments=async(value,{progress})=>{prepared++;input=value;job={...done,status:'pending',next:0,results:[]};progress(job);return new Promise(resolve=>release=resolve);};
  w.App.sb.resumeImport=async()=>{continued++;job=done;release(done);return done;};
  click('[data-one=import]');const file=doc.querySelector('#imp-file');Object.defineProperty(file,'files',{value:[new w.File(['fixture'],'fixture.xls')],configurable:true});file.dispatchEvent(new w.Event('change',{bubbles:true}));
  await until(()=>doc.querySelector('[data-act=run]'));assert.ok(doc.querySelector('[data-import-review]').textContent.includes('UI-BATCH-BLANK'));assert.ok(doc.querySelector('[data-import-review]').textContent.includes('сумма не подставляется'));click('[data-act=run]');await until(()=>prepared===1);
  assert.equal(input.groups.reduce((n,g)=>n+g.rows.length,0),3501);assert.equal(input.files[0].name,'fixture.xls');assert.ok(doc.querySelector('#imp-progress').textContent.includes('3 501'));
  w.App.activeSheet().close(true);click('[data-one=import]');await until(()=>doc.querySelector('[data-import-resume]'));click('[data-import-resume]');
  await until(()=>doc.querySelector('#imp-preview').textContent.includes('Загрузка завершена'));assert.equal(prepared,1);assert.equal(continued,1);assert.equal(legacyWrites,0);assert.equal(f.state.calls,0);assert.deepEqual(f.errors,[]);
  console.log('Import DOM PASS: 3501 rows, packaged import used by the real screen, close/reopen/resume, no duplicate legacy writes');
 }finally{f?.dom.window.close();server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
