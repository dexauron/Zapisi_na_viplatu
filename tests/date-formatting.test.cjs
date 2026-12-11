// Даты не меняются при ускорении длинных списков. Данные вымышлены.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../assets/common.js'),'utf8');
const fragment=source.slice(source.indexOf('  const money ='),source.indexOf('  const PAY ='));
function fixture(){
 let now='2026-12-11T20:59:59Z',calls=0;
 class Clock extends Date{constructor(...args){super(...(args.length?args:[now]));}toLocaleDateString(...args){calls++;return super.toLocaleDateString(...args);}}
 const c=vm.createContext({Intl,Date:Clock,window:{SverkaSearch:{}}});
 vm.runInContext(fragment+';globalThis.dates={today,isoDay,fmtDate,fmtShort,fmtMonth};',c);
 return {dates:c.dates,setNow:value=>now=value,calls:()=>calls};
}
test('Прежние русские даты, пустые значения и ошибочные даты сохраняют поведение',()=>{
 const {dates:d}=fixture();
 assert.equal(d.fmtDate('2026-12-11'),'11.12.2026');
 assert.equal(d.fmtShort('2026-12-11'),'11 дек');
 assert.equal(d.fmtMonth('2026-12'),'Декабрь 2026');
 assert.equal(d.isoDay('2026-12-11T22:30:00Z'),'2026-12-12');
 for(const fn of [d.isoDay,d.fmtDate,d.fmtShort]){assert.equal(fn(null),'');assert.equal(fn('broken'),'Invalid Date');}
});
test('Сегодня меняется в полночь магазина без перезагрузки приложения',()=>{
 const f=fixture();assert.equal(f.dates.today(),'2026-12-11');
 f.setNow('2026-12-11T21:00:00Z');assert.equal(f.dates.today(),'2026-12-12');
});
test('Длинный список переиспользует форматирование вместо повторной настройки для каждой строки',()=>{
 const f=fixture();for(let i=0;i<1000;i++){f.dates.fmtDate('2026-12-11');f.dates.fmtShort('2026-12-11');f.dates.today();}
 assert.equal(f.calls(),0,'Нельзя заново настраивать формат даты тысячи раз за одно открытие списка');
});
