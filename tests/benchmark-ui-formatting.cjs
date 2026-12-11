// Отдельный замер, не пороговый тест. node tests/benchmark-ui-formatting.cjs [git-ref]
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{performance}=require('node:perf_hooks');
const root=path.join(__dirname,'..'),ref=process.argv[2];
const source=ref?execFileSync('git',['show',ref+':assets/common.js'],{cwd:root,encoding:'utf8'}):fs.readFileSync(path.join(root,'assets/common.js'),'utf8');
const c=vm.createContext({Intl,Date,window:{SverkaSearch:{}}});
vm.runInContext(source.slice(source.indexOf('  const money ='),source.indexOf('  const PAY ='))+';globalThis.d={today,fmtDate,fmtShort};',c);
const rows=Array.from({length:1000},(_,i)=>'2026-12-'+String(i%28+1).padStart(2,'0')),samples=[];
let checksum=0;for(let run=0;run<8;run++){const start=performance.now();for(const day of rows)checksum+=c.d.fmtDate(day).length+c.d.fmtShort(day).length+c.d.today().length;samples.push(+(performance.now()-start).toFixed(2));}
const sorted=[...samples].sort((a,b)=>a-b);
console.log(JSON.stringify({scenario:'1000 строк: дата, короткая дата, сегодня',ref:ref||'working-tree',samplesMs:samples,p50Ms:sorted[3],p95Ms:sorted[7],peakRssMiB:+(process.resourceUsage().maxRSS/1024).toFixed(1),checksum}));
