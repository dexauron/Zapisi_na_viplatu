// Читает согласованную CSV-выгрузку SQL Editor без потери точности исходных JSON-строк.
'use strict';
const {gunzipSync}=require('node:zlib');
const {parse}=require('csv-parse/sync');
const P=require('../../assets/github/protocol.js'),S=require('../../assets/github/store.cjs');
const {TABLES}=require('./snapshot.cjs');
function decode(bytes){
 const raw=bytes[0]===31&&bytes[1]===139?gunzipSync(bytes,{maxOutputLength:256*1024*1024}):bytes;
 const records=parse(raw,{columns:true,bom:true,skip_empty_lines:false,max_record_size:64*1024*1024});
 const metadata=records.filter(r=>r.section==='metadata');
 if(metadata.length!==1)throw P.error('INVALID_SQL_EXPORT');
 const meta=JSON.parse(metadata[0].payload);
 if(meta.format!=='sverka-sql-export-v1'||meta.isolation!=='repeatable read'||meta.readonly!=='on'||!Array.isArray(meta.tables)||!Number.isFinite(Date.parse(meta.takenAt)))throw P.error('INCONSISTENT_SQL_EXPORT');
 const groups={business:new Map(),auth:new Map()};
 for(const r of records){
  if(Object.keys(r).join(',')!=='section,ordinal,rel,payload')throw P.error('INVALID_SQL_EXPORT');
  if(r.section==='metadata')continue;
  if(!Object.hasOwn(groups,r.section))throw P.error('INVALID_SQL_EXPORT');
  const p=JSON.parse(r.payload);
  if(!Number.isSafeInteger(p.part)||p.part<0||!Array.isArray(p.rows)||!Array.isArray(p.columns)||!Array.isArray(p.keys)||!Array.isArray(p.sequences)||!p.sequenceStates)throw P.error('INVALID_SQL_EXPORT');
  const g=groups[r.section];if(!g.has(r.rel))g.set(r.rel,[]);
  if(g.get(r.rel).some(old=>old.part===p.part))throw P.error('DUPLICATE_EXPORT_PART');g.get(r.rel).push(p);
 }
 if(S.canonical([...groups.business.keys()].sort())!==S.canonical([...TABLES].sort()))throw P.error('EXPORT_TABLE_SET_MISMATCH');
 const actual=[...new Set([...groups.auth.keys(),...groups.business.keys()])].sort();
 if(S.canonical(actual)!==S.canonical([...meta.tables].sort()))throw P.error('EXPORT_TABLE_SET_MISMATCH');
 const sequences={},spec=[],chunks=[];
 for(const table of TABLES){
  const parts=groups.business.get(table).sort((a,b)=>a.part-b.part),first=parts[0],buckets=Array.from({length:16},()=>[]),ids=new Set();
  for(const p of parts){
   for(const field of ['columns','keys','sequences','sequenceStates'])if(S.canonical(p[field])!==S.canonical(first[field]))throw P.error('EXPORT_SCHEMA_MISMATCH');
   for(const r of p.rows){
    if(!r||typeof r.row!=='string'||!Number.isSafeInteger(r.bucket)||r.bucket<0||r.bucket>15)throw P.error('INVALID_SQL_EXPORT');
    const value=JSON.parse(r.row),key=S.canonical(first.keys.map(k=>value[k]));
    if(ids.has(key))throw P.error('DUPLICATE_EXPORT_ROW');ids.add(key);buckets[r.bucket].push(r.row);
   }
  }
  spec.push({table,columns:first.columns,keys:first.keys,sequences:first.sequences});
  for(const [name,state] of Object.entries(first.sequenceStates)){if(Object.hasOwn(sequences,name))throw P.error('INVALID_SEQUENCE');sequences[name]=state;}
  for(let i=0;i<16;i++)chunks.push({id:table.replace('.','_')+'_'+String(i).padStart(2,'0'),data:S.canonical(buckets[i]),count:buckets[i].length});
 }
 const auth={format:'sverka-auth-recovery-v1',spec:[],tables:{},sequences:{}};
 for(const relation of [...groups.auth.keys()].sort()){
  if(!/^auth\.[a-z_][a-z0-9_]*$/.test(relation))throw P.error('INVALID_SQL_EXPORT');
  const name=relation.slice(5),parts=groups.auth.get(relation).sort((a,b)=>a.part-b.part),first=parts[0],rows=[];
  for(const p of parts){
   for(const field of ['columns','keys','sequences','sequenceStates'])if(S.canonical(p[field])!==S.canonical(first[field]))throw P.error('EXPORT_SCHEMA_MISMATCH');
   if(p.rows.some(r=>typeof r!=='string'))throw P.error('INVALID_SQL_EXPORT');rows.push(...p.rows);
  }
  // PostgreSQL COLLATE C сравнивает UTF-8 байты. JS sort иначе упорядочивает некоторые символы.
  rows.sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)));
  auth.spec.push({table:name,columns:first.columns,sequences:first.sequences});auth.tables[name]=rows;
  Object.assign(auth.sequences,first.sequenceStates);
 }
 return {metadata:meta,business:{spec,chunks,sequences},auth};
}
function census(value){
 const {createHash}=require('node:crypto');
 const check=rows=>({n:rows.length,md5:createHash('md5').update([...rows].sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b))).join('\n')).digest('hex')});
 const out=[];
 for(const spec of value.business.spec){const prefix=spec.table.replace('.','_')+'_';out.push({section:'business',rel:spec.table,...check(value.business.chunks.filter(c=>c.id.startsWith(prefix)).flatMap(c=>JSON.parse(c.data)))});}
 for(const [name,rows]of Object.entries(value.auth.tables))out.push({section:'auth',rel:'auth.'+name,...check(rows)});
 return out.sort((a,b)=>(a.section+':'+a.rel).localeCompare(b.section+':'+b.rel));
}
function verifyCensus(value,expected){
 if(!Array.isArray(expected))throw P.error('INVALID_SOURCE_CENSUS');
 const normalized=expected.map(v=>({section:v.section,rel:v.rel,n:Number(v.n),md5:v.md5})).sort((a,b)=>(a.section+':'+a.rel).localeCompare(b.section+':'+b.rel));
 if(S.canonical(census(value))!==S.canonical(normalized))throw P.error('SOURCE_COPY_CHANGED');
 return true;
}
module.exports={decode,census,verifyCensus};
