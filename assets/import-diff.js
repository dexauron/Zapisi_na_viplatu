// Предварительное сравнение; итог импорта подтверждает сервер.
(function(root){
'use strict';
const lengths={title:100,num:40,kontr:300,in_no:60,basis:200,article:100,cash:100,comment:500};
const text=(v,n)=>String(v??'').trim().slice(0,n), cents=v=>Math.round(Number(v||0)*100);
const key=r=>[text(r.title,100),text(r.num,40),String(r.year||r.at?.slice(0,4)||'')].join('|');
const names={doc_at:'Дата',kontr:'Контрагент',inc:'Приход',dec:'Оплата / возврат',retail:'В рознице',in_no:'Входящий №',pay_due:'Оплатить до',basis_key:'Основание',article:'Статья',cash:'Касса',comment:'Комментарий',deleted:'Удалён в 1С',money_src:'Источник суммы'};
function compare(groups,existing){
 const docs=new Map(existing.map(d=>[key(d),{...d}])),out=[];
 for(const g of groups)for(const r of g.rows){
  const id=key(r),old=docs.get(id),next={...old,title:text(r.title,100),num:text(r.num,40),year:Number(r.at?.slice(0,4)),doc_at:r.at,kontr:text(r.kontr,300).replace(/\s+/g,' '),deleted:false};
  if(!next.title||!next.num||!next.year||!next.kontr||Number(r.inc||0)<0||Number(r.dec||0)<0){out.push({key:id,title:r.title,num:r.num,status:'skipped',changes:[]});continue;}
  for(const field of g.fields||[]){if(['inc','dec'].includes(field)&&old?.money_src==='v'&&r.src!=='v')continue;const target=field==='basis'?'basis_key':field;
   if(['inc','dec'].includes(field))next[target]=cents(r[field])/100;
   else if(field==='retail')next[target]=r[field]==null?null:cents(r[field])/100;
   else if(field==='pay_due')next[target]=r[field]||null;
   else if(lengths[field])next[target]=text(r[field],lengths[field])||null;
  }
  if(g.fields.includes('inc')&&r.src==='v')next.money_src='v';
  const normalized=(k,v)=>['inc','dec','retail'].includes(k)?v==null?null:cents(v):k==='doc_at'?String(v||'').replace(' ','T').replace(/(?:\.0+)?(?:Z|\+00:00)?$/,''):v??null;
  const changes=old?Object.keys(names).filter(k=>normalized(k,old[k])!==normalized(k,next[k])).map(k=>({field:names[k],before:old[k],after:next[k]})):[];
  out.push({key:id,title:next.title,num:next.num,status:!old?'added':changes.length?'changed':'same',changes});docs.set(id,next);
 }
 return out;
}
const api={compare};if(typeof module==='object'&&module.exports)module.exports=api;else root.SverkaImportDiff=api;
})(typeof window==='undefined'?globalThis:window);
