// Сборка XLSX в отдельном потоке; запасной формат Excel не требует загрузки библиотеки.
(function(root){
'use strict';
const source=typeof document==='object'?document.currentScript?.src:null;
const escape=v=>String(v??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
function split(sheets){
 const out=[],used=new Set();
 for(const sh of sheets){
  const base=String(sh.name||'Лист').replace(/[\\/?*\[\]:]/g,' ').replace(/^'+|'+$/g,'')||'Лист';
  for(let at=0;at<Math.max(1,sh.rows.length);at+=65000){
   let suffix=at?' '+(Math.floor(at/65000)+1):'',name=base.slice(0,31-suffix.length)+suffix,n=1;
   while(used.has(name.toLowerCase())){suffix=' '+(++n);name=base.slice(0,31-suffix.length)+suffix;}
   used.add(name.toLowerCase());out.push({...sh,name,rows:sh.rows.slice(at,at+65000)});
  }
 }return out;
}
async function xml(sheets){
 const parts=['<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">'];
 for(const sh of sheets){
  parts.push('<Worksheet ss:Name="'+escape(sh.name)+'"><Table>');
  const rows=[sh.head,...sh.rows];
  for(let i=0;i<rows.length;i++){
   parts.push('<Row>'+rows[i].map(v=>'<Cell><Data ss:Type="'+(typeof v==='number'&&Number.isFinite(v)?'Number':'String')+'">'+escape(v)+'</Data></Cell>').join('')+'</Row>');
   if(i%500===499)await pause();
  }parts.push('</Table></Worksheet>');
 }parts.push('</Workbook>');return new Blob(parts,{type:'application/vnd.ms-excel;charset=utf-8'});
}
async function create(input,{workerFactory,timeout=20000}={}){
 const sheets=split(input);
 try{
  const url=new URL('../excel-worker.js',source||new URL('assets/services/excel.js',root.location?.href||'http://localhost/'));if(source)url.search=new URL(source).search;
  const worker=workerFactory?workerFactory(url):new root.Worker(url);
  const buffer=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{worker.terminate();reject(new Error('Excel timeout'));},timeout);
   const finish=(fn,value)=>{clearTimeout(timer);worker.terminate();fn(value);};
   worker.onmessage=e=>e.data?.buffer?finish(resolve,e.data.buffer):finish(reject,new Error('Excel error'));
   worker.onerror=()=>finish(reject,new Error('Excel worker unavailable'));
   try{worker.postMessage({sheets});}catch(e){finish(reject,e);}
  });return {blob:new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),extension:'xlsx'};
 }catch{return {blob:await xml(sheets),extension:'xml'};}
}
const api={create};if(typeof module==='object'&&module.exports)module.exports=api;else root.ExcelService=api;
})(typeof window==='object'?window:globalThis);
