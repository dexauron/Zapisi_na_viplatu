// Чтение только личного шифрованного набора из одного точного коммита.
// До завершения входа и приёмки не подключается к рабочим HTML.
(function(root){
'use strict';
const P=typeof module==='object'&&module.exports?require('./protocol.js'):root.SverkaGitProtocol;
const FORMAT='sverka.github.key.v1',SHA=/^[a-f0-9]{40}$/;
const clone=value=>JSON.parse(JSON.stringify(value));
class Reader{
 constructor({store,profile,head,read}){
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(store||'')||!/^[a-f0-9-]{36}$/i.test(profile?.id||'')||!Number.isSafeInteger(profile.epoch)||profile.epoch<1||typeof head!=='function'||typeof read!=='function')throw P.error('INVALID_READER_CONFIG');
  if(P.un64(profile.readKey,32).length!==32)throw P.error('INVALID_READER_CONFIG');this.store=store;this.profile={...profile};this.head=head;this.read=read;
  this.current=null;this.revision=0;this.tables=new Map();this.generation=0;
 }
 async open(envelope,audience,revision){
  const c={format:FORMAT,store:this.store,audience,revision};
  if(!envelope||envelope.alg!=='AES-256-GCM'||Object.keys(c).some(k=>envelope[k]!==c[k])||!Number.isSafeInteger(revision)||revision<1)throw P.error('INVALID_VIEW');
  return P.openKey({v:1,iv:envelope.iv,data:envelope.ciphertext},this.profile.readKey,c);
 }
 async refresh(){
  const generation=++this.generation;
  // При ошибке обновления прежний набор не выдаётся за проверенное актуальное состояние.
  this.current=null;this.tables.clear();
  const head=await this.head();if(!SHA.test(head))throw P.error('INVALID_HEAD');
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
  this.current={head,view,generation};return {head,revision:this.revision,bootstrap:clone(view.bootstrap),identity:view.identity?clone(view.identity):null};
 }
 async table(name){
  const current=this.current;if(!current)throw P.error('VIEW_NOT_READY');
  if(!Object.hasOwn(current.view.tables,name))throw P.error('ACCESS_DENIED');
  if(this.tables.has(name))return clone(this.tables.get(name));
  const rows=[];
  for(const id of current.view.tables[name]){
   const c=current.view.chunks[id];if(c.empty===true)continue;
   const part=await this.open(await this.read(c.path,current.head),c.audience,c.revision);
   if(!Array.isArray(part)||part.some(v=>typeof v!=='string'))throw P.error('INVALID_VIEW');
   for(const value of part){const row=JSON.parse(value);if(!row||typeof row!=='object'||Array.isArray(row))throw P.error('INVALID_VIEW');rows.push(row);}
  }
  if(current!==this.current||current.generation!==this.generation)throw P.error('VIEW_SUPERSEDED');
  this.tables.set(name,rows);return clone(rows);
 }
 close(){this.generation++;this.current=null;this.tables.clear();}
}
if(typeof module==='object'&&module.exports)module.exports={Reader};else root.SverkaGitReader={Reader};
})(typeof window==='object'?window:globalThis);
