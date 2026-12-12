// Состав доступной рабочей копии. Физическое хранение выполняет репозиторий.
(function(root){
'use strict';
function normalize(value,project){
 if(value?.me?.active!==true||!['admin','employee'].includes(value.me.role))throw new Error('Нет сохранённой копии активной учётной записи');
 const admin=value.me.role==='admin',list=name=>Array.isArray(value[name])?value[name]:[];
 return {...value,project,reps:list('reps'),stores:list('stores'),orders:list('orders'),payouts:admin?list('payouts'):[],
  access:admin?list('access'):[],repUsers:admin?list('repUsers'):[],staff:list('staff'),
  unrec:admin?value.unrec||null:null,open1c:admin?value.open1c||null:null,dbMb:admin?value.dbMb??null:null};
}
function create({repository,project}){
 return {read:async(slot,owner)=>{const value=await repository.read(slot,owner);return slot==='copy'&&value?normalize(value,project):value;},
  write:(slot,owner,value)=>repository.write(slot,owner,slot==='copy'?normalize(value,project):value),
  remove:(...args)=>repository.remove(...args),warning:owner=>repository.warning(owner)};
}
const api={normalize,create};if(typeof module==='object'&&module.exports)module.exports=api;else root.LocalCopyService=api;
})(typeof window==='object'?window:globalThis);
