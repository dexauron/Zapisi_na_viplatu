'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const B=require('../scripts/github/snapshot.cjs'),S=require('../assets/github/store.cjs');
async function fixture(){
 const options={store:'snapshot_read_fixture',key:randomBytes(32).toString('base64'),schemaHash:'a'.repeat(64)};
 const spec=B.TABLES.map(table=>({table,columns:['id','amount','code'],keys:['id'],sequences:[]}));
 const chunks=spec.flatMap(s=>Array.from({length:16},(_,i)=>{
  const rows=i<2?[JSON.stringify({id:s.table+'_'+i,amount:'1234567890.01',code:'0000000000000000123'})]:[];
  return {id:s.table.replace('.','_')+'_'+String(i).padStart(2,'0'),data:JSON.stringify(rows),count:rows.length};
 }));
 const snapshot={spec,chunks,sequences:{}},encoded=await B.encodeSnapshot(snapshot,options),files=new Map(encoded.files.map(f=>[f.path,f.envelope]));
 return {options,snapshot,root:encoded.root,files};
}
test('Снимок читается параллельно с ограничением, сохраняет порядок, точные деньги и коды',async()=>{
 const f=await fixture();let active=0,peak=0,reads=0;
 const actual=await B.decodeSnapshot(f.root,{...f.options,read:async path=>{
  active++;reads++;peak=Math.max(peak,active);
  try{await new Promise(resolve=>setImmediate(resolve));return f.files.get(path);}finally{active--;}
 }});
 assert.deepEqual(actual,f.snapshot);
 assert.equal(reads,B.TABLES.length*2);
 assert.ok(peak>1,'Части должны загружаться параллельно');
 assert.ok(peak<=4,'Не более четырёх одновременных загрузок');
});
test('Подмена содержимого части не превращается в успешный или частичный снимок',async()=>{
 const f=await fixture(),entry=Object.values(f.root.chunks).find(c=>c.path),envelope=f.files.get(entry.path);
 f.files.set(entry.path,await S.sealKey({gzip:require('node:zlib').gzipSync('["altered-fixture"]').toString('base64')},f.options.key,{store:f.options.store,audience:envelope.audience,revision:envelope.revision}));
 await assert.rejects(B.decodeSnapshot(f.root,{...f.options,read:async path=>f.files.get(path)}),{code:'INVALID_SNAPSHOT'});
});
