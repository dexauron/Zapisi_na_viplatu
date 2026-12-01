'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const W=require('../scripts/github/workspace.cjs'),D=require('../assets/import-diff.js');
test('Вложения: разрешённые подписи, размер и запрет HTML/SVG',()=>{
 const file=(name,type,bytes)=>({name,type,data:Buffer.from(bytes).toString('base64')});
 assert.equal(W.validateFile(file('чек.pdf','application/pdf','%PDF-1.7')).size,8);
 for(const f of [file('page.svg','image/svg+xml','<svg/>'),file('x.pdf','application/pdf','<html>'),file('x.txt','text/plain','a\0b'),file('large.txt','text/plain',Buffer.alloc(1048577,65))])assert.throws(()=>W.validateFile(f));
 assert.equal(W.validateFile(file('../чек.txt','text/plain','пояснение')).name,'.._чек.txt');
});
test('Персональная выдача: вложения только для доступных записей',()=>{
 const all={'payouts:1':{key:'private'},'orders:2':{text:'shared'},'unknown:2':{}};
 assert.deepEqual(W.visible(all,{orders:new Set(['2'])}),{'orders:2':{text:'shared'}});
});

test('Отказ по лимиту обсуждений не изменяет сохраняемый снимок',async()=>{
 const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
 const db={query:async sql=>{
  if(sql.startsWith('select s.role'))return {rows:[{role:'admin',active:true,email:'fixture@test.local'}]};
  if(sql.startsWith('select id from'))return {rows:[{id}]};
  if(sql.startsWith('select full_name'))return {rows:[{full_name:'Тестовый сотрудник'}]};
  if(/^(set local role|reset role|select set_config)/.test(sql))return {rows:[]};
  throw Error('Unexpected SQL');
 }};
 const extra={workspace:{['orders:'+other]:{version:1,comments:[{text:'x'.repeat(8*1024*1024-2000)}],files:[]}}},before=structuredClone(extra);
 await assert.rejects(W.execute(db,{kind:'staff',active:true,userId:id},{entity:'orders',id,version:0,action:'comment',text:'x'.repeat(4000)},extra,{store:'fixture'}),{code:'WORKSPACE_LIMIT'});
 assert.deepEqual(extra,before);
});
test('Сравнение импорта сохраняет приоритет ведомости и показывает изменения',()=>{
 const old={title:'Приход',num:'001',year:2026,doc_at:'2026-11-01T00:00:00',kontr:'Компания',inc:100,dec:0,money_src:'v',deleted:false};
 const row={title:'Приход',num:'001',at:'2026-11-01T00:00:00',kontr:'Компания',inc:999,dec:0,src:'l'};
 assert.equal(D.compare([{fields:['inc','dec'],rows:[row]}],[old])[0].status,'same');
 const diff=D.compare([{fields:['inc','dec'],rows:[{...row,src:'v',inc:120}]}],[old])[0];assert.equal(diff.status,'changed');assert.deepEqual(diff.changes,[{field:'Приход',before:100,after:120}]);
 assert.equal(D.compare([{fields:['inc'],rows:[row]}],[])[0].status,'added');
 assert.equal(D.compare([{fields:['inc'],rows:[{...row,kontr:''}]}],[])[0].status,'skipped');
 assert.equal(D.compare([{fields:[],rows:[{...row,kontr:'<script>'}]}],[old])[0].changes[0].after,'<script>');
});
