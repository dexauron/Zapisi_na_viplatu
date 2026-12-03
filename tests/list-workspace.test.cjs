'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{groupRows,totals}=require('../assets/list-workspace.js');
const {sortDates}=require('../assets/list-workspace.js');
test('Группы ИП объединяют записи компании, пустой ИП не смешивает поставщиков',()=>{
 const rows=[{id:'a',supplierId:'1',company:'ИП Пример'},{id:'b',supplierId:'2',company:' ип   пример '},{id:'c',supplierId:'3',company:''},{id:'d',supplierId:'4',company:null},{id:'e',supplierId:'3',company:''},{id:'f',supplierId:'1',company:'ООО Пример'}];
 const groups=groupRows(rows,r=>r,'company');assert.equal(groups.length,4);assert.deepEqual(groups.map(g=>g.rows.length),[2,2,1,1]);
});
test('Порядок дат учитывает месяц и год, пустые даты всегда в конце',()=>{
 const rows=[{date:'2027-01-01'},{date:null},{date:'2026-12-31'},{date:'2026-02-01'},{date:'2026-01-31'}],original=JSON.stringify(rows);
 assert.deepEqual(sortDates(rows,r=>r).map(r=>r.date),['2026-01-31','2026-02-01','2026-12-31','2027-01-01',null]);
 assert.deepEqual(sortDates(rows,r=>r,'desc').map(r=>r.date),['2027-01-01','2026-12-31','2026-02-01','2026-01-31',null]);
 assert.equal(JSON.stringify(rows),original);
});
test('Сортировка большого списка вычисляет сведения каждой строки один раз',()=>{
 const rows=Array.from({length:25000},(_,i)=>({id:i,date:'2026-12-'+String(i%28+1).padStart(2,'0')}));let reads=0;
 const sorted=sortDates(rows,r=>{reads++;return r;});
 assert.equal(reads,rows.length);assert.equal(sorted.length,rows.length);assert.equal(new Set(sorted).size,rows.length);
});
test('Одинаковые имена не объединяют разных поставщиков',()=>{const rows=[{id:'one',supplierId:'a',supplier:'Одинаковое имя'},{id:'two',supplierId:'b',supplier:'Одинаковое имя'}];assert.equal(groupRows(rows,r=>r,'supplier').length,2);assert.equal(groupRows(rows,r=>r,'representative').length,2);});
test('Вложенные группы не меняют количество и сумму записей',()=>{const rows=Array.from({length:501},(_,i)=>({id:String(i),supplierId:i%7,supplier:String(i%7),status:i%2?'Проверено':'Не проверено',debt:i}));const outer=groupRows(rows,r=>r,'supplier'),nested=outer.flatMap(g=>groupRows(g.rows,r=>r,'status'));assert.equal(nested.reduce((n,g)=>n+g.rows.length,0),501);assert.equal(nested.reduce((n,g)=>n+totals(g.rows,r=>r).debt,0),125250);});
test('Непроверенный долг остаётся отдельной неизвестной частью',()=>{assert.deepEqual(totals([{unchecked:10001},{debt:20002,reserved:10000,paid:0}],r=>r),{unchecked:10001,debt:20002,reserved:10000,paid:0});assert.deepEqual(totals([{unchecked:10001}],r=>r),{unchecked:10001});assert.throws(()=>totals([{debt:Number.MAX_SAFE_INTEGER},{debt:1}],r=>r));});
