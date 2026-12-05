// Чтение только личного шифрованного набора из одного точного коммита.
// До завершения входа и приёмки не подключается к рабочим HTML.
(function(root){
'use strict';
const P=typeof module==='object'&&module.exports?require('./protocol.js'):root.SverkaGitProtocol;
const FORMAT='sverka.github.key.v1',SHA=/^[a-f0-9]{40}$/;
const clone=value=>JSON.parse(JSON.stringify(value));
class Reader{
 constructor({store,profile,head,read,cache}){
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(store||'')||!/^[a-f0-9-]{36}$/i.test(profile?.id||'')||!Number.isSafeInteger(profile.epoch)||profile.epoch<1||typeof head!=='function'||typeof read!=='function')throw P.error('INVALID_READER_CONFIG');
  if(P.un64(profile.readKey,32).length!==32)throw P.error('INVALID_READER_CONFIG');this.store=store;this.profile={...profile};this.head=head;this.read=read;this.cache=cache;
  this.current=null;this.revision=0;this.tables=new Map();this.rawTables=new Map();this.parts=new Map();this.generation=0;
 }
 async open(envelope,audience,revision){
  const c={format:FORMAT,store:this.store,audience,revision};
  if(!envelope||envelope.alg!=='AES-256-GCM'||Object.keys(c).some(k=>envelope[k]!==c[k])||!Number.isSafeInteger(revision)||revision<1)throw P.error('INVALID_VIEW');
  return this.inflate(await P.openKey({v:1,iv:envelope.iv,data:envelope.ciphertext},this.profile.readKey,c));
 }
 async inflate(part){
  if(part?.compression==='gzip'){
    const bytes=P.un64(part.data,64*1024*1024);let text;
    if(typeof require==='function')text=require('node:zlib').gunzipSync(bytes,{maxOutputLength:64*1024*1024}).toString('utf8');
    else{
     const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader(),chunks=[];let size=0;
     for(;;){const result=await stream.read();if(result.done)break;size+=result.value.length;if(size>64*1024*1024){await stream.cancel();throw P.error('INVALID_VIEW');}chunks.push(result.value);}
     const all=new Uint8Array(size);let offset=0;for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.length;}text=new TextDecoder('utf-8',{fatal:true}).decode(all);
   }
    part=JSON.parse(text);
  }
  return part;
 }
 async refresh(){
  const generation=++this.generation;
  // При ошибке обновления прежний набор не выдаётся за проверенное актуальное состояние.
  const previous=this.current;this.current=null;
  let head;try{head=await this.head();if(!SHA.test(head))throw P.error('INVALID_HEAD');}
  catch(e){if(generation===this.generation){this.tables.clear();this.rawTables.clear();}throw e;}
  if(generation!==this.generation)throw P.error('VIEW_SUPERSEDED');
  // SHA проверен заново: тот же коммит означает тот же уже проверенный набор.
  if(previous?.head===head){
   this.current={...previous,generation};
   return {head,revision:this.revision,bootstrap:clone(previous.view.bootstrap),identity:previous.view.identity?clone(previous.view.identity):null};
  }
  const envelope=await this.read('data/v1/views/'+this.profile.id+'.enc',head);
  const view=await this.open(envelope,this.profile.id,envelope?.revision);
  if(generation!==this.generation)throw P.error('VIEW_SUPERSEDED');
  if(envelope.revision<this.revision)throw P.error('VIEW_ROLLBACK');
  if(view.actor!==this.profile.id||view.epoch!==this.profile.epoch||typeof view.revoked!=='boolean'||!view.tables||!view.chunks)throw P.error('INVALID_VIEW');
  this.revision=envelope.revision;
  if(view.revoked)throw P.error('ACCESS_DENIED');
  // Список путей нельзя подменить ссылкой на чужой набор, receipt или произвольный URL.
  for(const [table,ids] of Object.entries(view.tables)){
   if(!/^[a-z_][a-z0-9_]{0,62}$/.test(table)||!Array.isArray(ids)||ids.length!==16)throw P.error('INVALID_VIEW');
   for(let i=0;i<ids.length;i++){
    const id=table+'_'+i,c=view.chunks[id];
    if(ids[i]!==id||!c||typeof c.hash!=='string')throw P.error('INVALID_VIEW');
    if(c.empty===true){if(Object.keys(c).sort().join(',')!=='empty,hash')throw P.error('INVALID_VIEW');continue;}
    const audience=this.profile.id+'_'+id;
    if(c.audience!==audience||c.path!=='data/v1/views/'+audience+'.enc'||!Number.isSafeInteger(c.revision)||c.revision<1)throw P.error('INVALID_VIEW');
   }
  }
  // Коммит очереди может не менять личные таблицы. Сохраняем только проверенные
  // неизменившиеся части; старые версии не накапливаются в памяти вкладки.
  for(const name of new Set([...this.tables.keys(),...this.rawTables.keys()])){
   const signature=v=>v?.tables?.[name]?.map(id=>v.chunks[id]);
   if(P.canonical(signature(previous?.view)||null)!==P.canonical(signature(view)||null)){
    this.tables.delete(name);this.rawTables.delete(name);
   }
  }
  const kept=new Set(Object.values(view.chunks).filter(c=>!c.empty).map(c=>c.audience+':'+c.revision+':'+c.hash));
  for(const key of this.parts.keys())if(!kept.has(key))this.parts.delete(key);
  this.current={head,view,generation};return {head,revision:this.revision,bootstrap:clone(view.bootstrap),identity:view.identity?clone(view.identity):null};
 }
 async table(name,{raw=false}={}){
  const current=this.current;if(!current)throw P.error('VIEW_NOT_READY');
  if(!Object.hasOwn(current.view.tables,name))throw P.error('ACCESS_DENIED');
  if(raw&&this.rawTables.has(name))return [...this.rawTables.get(name)];
  if(!raw&&this.tables.has(name))return clone(this.tables.get(name));
  const parts=await Promise.all(current.view.tables[name].map(async id=>{
   const c=current.view.chunks[id];if(c.empty===true)return [];
   const key=c.audience+':'+c.revision+':'+c.hash;
   if(this.parts.has(key))return this.parts.get(key);
   const check=()=>{if(current!==this.current||current.generation!==this.generation)throw P.error('VIEW_SUPERSEDED');};
   const decode=async envelope=>{
    const part=await this.open(envelope,c.audience,c.revision);
    if(!Array.isArray(part)||part.some(v=>typeof v!=='string'))throw P.error('INVALID_VIEW');
    for(const value of part){const row=JSON.parse(value);if(!row||typeof row!=='object'||Array.isArray(row))throw P.error('INVALID_VIEW');}
    return part;
   };
   // Как подпись части и поколение ключа в каталоге: технический SHA всей
   // ветки не инвалидирует неизменённый шифротекст. На часть — одна копия.
   const cacheKey='part:'+this.store+':'+this.profile.id+':'+this.profile.epoch+':'+id;
   let part,cached;try{cached=await this.cache?.get('ciphertext',cacheKey);}catch{}
   check();
   if(cached?.revision===c.revision&&cached.hash===c.hash)try{part=await decode(cached.envelope);}catch{}
   if(!part){
    const envelope=await this.read(c.path,current.head);part=await decode(envelope);check();
    try{await this.cache?.put('ciphertext',cacheKey,{revision:c.revision,hash:c.hash,envelope});}catch{}
   }
   check();
   this.parts.set(key,part);return part;
  }));
  const rows=parts.flat();
  if(current!==this.current||current.generation!==this.generation)throw P.error('VIEW_SUPERSEDED');
  this.rawTables.set(name,rows);if(raw)return [...rows];
  const parsed=rows.map(JSON.parse);this.tables.set(name,parsed);return clone(parsed);
 }
 close(){this.generation++;this.current=null;this.tables.clear();this.rawTables.clear();this.parts.clear();}
}
if(typeof module==='object'&&module.exports)module.exports={Reader};else root.SverkaGitReader={Reader};
})(typeof window==='object'?window:globalThis);
