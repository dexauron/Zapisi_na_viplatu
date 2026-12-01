'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{drainLoop}=require('../scripts/github/drain-loop.cjs');
test('Обработчик дожидается итоговой команды после передачи частей без нового запуска',async()=>{
 let clock=0,calls=0;const batches=[{processed:19,invalid:0,pending:0},{processed:0,invalid:0,pending:0},{processed:1,invalid:0,pending:0}];
 const r=await drainLoop({now:()=>clock,pause:async ms=>clock+=ms,drainBatch:async()=>{calls++;return batches.shift()||{processed:0,invalid:0,pending:0};}});
 assert.deepEqual(r,{processed:20,invalid:0,pending:0});assert.ok(calls>3);assert.ok(clock>=64000&&clock<=66000);
});
test('Временная ошибка не крутится бесконечно, время выполнения ограничено',async()=>{
 let calls=0;assert.deepEqual(await drainLoop({drainBatch:async()=>{calls++;return {processed:0,invalid:0,pending:1};}}),{processed:0,invalid:0,pending:1});assert.equal(calls,1);
 let clock=0;const r=await drainLoop({now:()=>clock,maxMs:6000,pause:async ms=>clock+=ms,drainBatch:async()=>({processed:1,invalid:0,pending:0})});assert.equal(r.processed,3);assert.equal(clock,6000);
});
