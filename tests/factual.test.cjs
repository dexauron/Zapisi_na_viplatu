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
