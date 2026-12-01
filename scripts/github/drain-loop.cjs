// Короткое ожидание продолжения загрузки позволяет не запускать среду заново для каждой команды.
'use strict';
async function drainLoop({drainBatch,now=()=>Date.now(),pause=ms=>new Promise(r=>setTimeout(r,ms)),idleMs=60000,maxMs=11*60*1000}){
 const result={processed:0,invalid:0,pending:0},started=now();let lastWork=started;
 for(let batch=0;batch<1000&&now()-started<maxMs;batch++){
  const current=await drainBatch();for(const key of Object.keys(result))result[key]+=current[key];
  if(current.pending)break;
  const count=current.processed+current.invalid;
  if(count)lastWork=now();else if(now()-lastWork>=idleMs)break;
  if(count<20)await pause(2000);
 }
 return result;
}
module.exports={drainLoop};
