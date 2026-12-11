// Одинаковые вымышленные данные, отдельный холодный кэш для каждого запроса.
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{execFileSync}=require('node:child_process'),{performance}=require('node:perf_hooks');
const root=path.join(__dirname,'..'),ref=process.argv[2];
const source=ref?execFileSync('git',['show',ref+':assets/search.js'],{cwd:root,encoding:'utf8'}):fs.readFileSync(path.join(root,'assets/search.js'),'utf8');
const rows=Array.from({length:5000},(_,i)=>({id:i,names:['Тестовый представитель '+i%100],companies:['ИП Пример '+i%25],numbers:['ПФ'+String(i).padStart(6,'0')],amounts:[123.45+i],text:['Тестовая запись']}));
const results=[];
for(const query of ['представитель 17','ПФ000017','140,45']){
 const c=vm.createContext({module:{exports:{}}});vm.runInContext(source,c);const Search=c.module.exports,samples=[];let found;
 for(let i=0;i<5;i++){const start=performance.now();found=Search.rank(query,rows,r=>r);samples.push(+(performance.now()-start).toFixed(2));}
 const warm=samples.slice(1).sort((a,b)=>a-b);results.push({query,rows:rows.length,matches:found.length,checksum:found.reduce((s,r)=>s+r.id,0),coldMs:samples[0],warmMedianMs:+((warm[1]+warm[2])/2).toFixed(2),samplesMs:samples});
}console.log(JSON.stringify({ref:ref||'working-tree',results}));
