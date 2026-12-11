// Библиотека уже входит в проект; данные остаются на устройстве.
'use strict';
const library=new URL('../vendor/xlsx.core.min.js',self.location.href);library.search=self.location.search;
importScripts(library.href);
self.onmessage=event=>{
 try{
  const wb=XLSX.utils.book_new();
  for(const sh of event.data.sheets){const ws=XLSX.utils.aoa_to_sheet([sh.head,...sh.rows]);ws['!cols']=(sh.widths||sh.head.map(()=>20)).map(w=>({wch:w}));XLSX.utils.book_append_sheet(wb,ws,sh.name);}
  const buffer=XLSX.write(wb,{type:'array',bookType:'xlsx'});self.postMessage({buffer},[buffer]);
 }catch{self.postMessage({error:true});}
};
