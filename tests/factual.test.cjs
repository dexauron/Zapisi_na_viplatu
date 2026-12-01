const {test}=require('node:test');
const assert=require('node:assert/strict');
const F=require('../assets/factual.js');
test('Фактическая сверка: копейки без скрытого округления',()=>{
  assert.equal(F.cents('1 234,56'),123456);assert.equal(F.decimal(-123456),'-1234.56');
  for(const v of ['',null,'NaN','Infinity','1.001','9007199254740992'])assert.throws(()=>F.cents(v));
});
test('Пропущенный РКО вычитается из обычной корректировки',()=>{
  assert.deepEqual(F.plan('-1000','-300','600'),{base:-100000,actual:-30000,cash:60000,after:-40000,adjustment:10000});
  for(let b=0;b<10000;b+=137)for(let cash=0;cash<=b;cash+=113){const p=F.plan(F.decimal(-b),F.decimal(-71),F.decimal(cash));assert.equal(p.base+p.cash+p.adjustment,p.actual);}
});
test('Незавершённый или устаревший поставщик не готов',()=>{
  assert.equal(F.ready({confirmed_at:null,stale:false,unchecked:0}),false);
  assert.equal(F.ready({confirmed_at:'date',stale:true,unchecked:0}),false);
  assert.equal(F.ready({confirmed_at:'date',stale:false,unchecked:1}),false);
  assert.equal(F.ready({confirmed_at:'date',stale:false,unchecked:0}),true);
});
test('Ручной план: РКО первым, корректировка отдельно, устаревшие и нулевые исключены',()=>{
 const s={rep_id:'a',name:'Тест',base:'-1000',actual_balance:'-300',cash:'600',confirmed_at:'date',unchecked:0,stale:false};
 const out={check:{as_of:'2026-11-20'},suppliers:[s,{...s,rep_id:'stale',stale:true},{...s,rep_id:'zero',base:'0',actual_balance:'0',cash:'0'}],cash_items:[{rep_id:'a',id:'cash',amount:'600',paid_on:'2026-11-19',invoice_no:'001'},{rep_id:'stale',amount:'800'}]};
 const steps=F.manualSteps(out);assert.equal(steps.length,2);assert.equal(steps[0].kind,'РКО');assert.equal(steps[0].amount,60000);assert.equal(steps[1].amount,10000);assert.equal(steps[1].kind,'Корректировка');assert.equal(steps[0].number,'001');assert.equal(steps[0].date,'2026-11-19');
});
