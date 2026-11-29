// Разбиение документов до отправки: один import_id и окончание только после всех пачек.
// Не выполняет запись; рабочий импорт продолжает использовать прежний провайдер.
(function(root){
'use strict';
const P=typeof module==='object'&&module.exports?require('./protocol.js'):root.SverkaGitProtocol;
const encoder=new TextEncoder(),MAX_BYTES=32000,MAX_ROWS=100000,MAX_TOTAL=64*1024*1024;
const size=value=>encoder.encode(P.canonical(value)).length;
function plan({p_import,groups,p_scopes=[],p_files=[]}){
 if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(p_import||'')||!Array.isArray(groups)||!groups.length||!Array.isArray(p_scopes)||!Array.isArray(p_files))throw P.error('INVALID_IMPORT');
 const operations=[];let count=0,total=0;
 for(const group of groups){
  if(!group||!Array.isArray(group.fields)||!Array.isArray(group.rows)||group.fields.some(f=>typeof f!=='string')||new Set(group.fields).size!==group.fields.length)throw P.error('INVALID_IMPORT');
  const base={type:'rpc',name:'import_docs',args:{p_import,p_fields:group.fields,p_rows:[]}};
  const overhead=size(base);if(overhead>MAX_BYTES)throw P.error('IMPORT_METADATA_TOO_LARGE');
  let rows=[],bytes=overhead;
  for(const row of group.rows){
   if(++count>MAX_ROWS||!row||typeof row!=='object'||Array.isArray(row))throw P.error('INVALID_IMPORT');
   const n=size(row);total+=n;if(total>MAX_TOTAL)throw P.error('IMPORT_TOO_LARGE');
   if(overhead+n>MAX_BYTES)throw Object.assign(P.error('IMPORT_ROW_TOO_LARGE'),{row:count});
   if(rows.length&&bytes+n+1>MAX_BYTES){operations.push({...base,args:{...base.args,p_rows:rows}});rows=[];bytes=overhead;}
   bytes+=n+(rows.length?1:0);rows.push(row);
  }
  if(rows.length)operations.push({...base,args:{...base.args,p_rows:rows}});
 }
 // Пустая выгрузка не является основанием пометить существующие документы удалёнными.
 if(!count)throw P.error('EMPTY_IMPORT');
 const finish={type:'rpc',name:'finish_import',args:{p_import,p_scopes,p_files}};
 if(size(finish)>MAX_BYTES)throw P.error('IMPORT_METADATA_TOO_LARGE');
 operations.push(finish);
 // Каноническая копия исключает изменение уже проверенного пакета вызывающим кодом.
 return {importId:p_import,rows:count,operations:JSON.parse(P.canonical(operations))};
}
const api={plan,MAX_BYTES};
if(typeof module==='object'&&module.exports)module.exports=api;else root.SverkaGitImportPlan=api;
})(typeof window==='object'?window:globalThis);
