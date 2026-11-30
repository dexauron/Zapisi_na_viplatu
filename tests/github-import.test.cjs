'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const {plan,MAX_BYTES}=require('../assets/github/import-plan.js');
const P=require('../assets/github/protocol.js'),{Queue}=require('../assets/github/queue.js');
const input=rows=>({p_import:randomUUID(),groups:[{fields:['inc','dec'],rows}],p_scopes:[{title:'Приходная накладная',from:'2026-01-01',to:'2026-12-31'}]});
test('Большая выгрузка разбивается по байтам UTF-8, без потери нулей, строк и копеек',()=>{
 const rows=Array.from({length:2000},(_,i)=>({num:String(i).padStart(9,'0'),kontr:'Вымышленный поставщик '.repeat(5),inc:'12345.67',dec:'0.00'}));
 const args=input(rows),p=plan(args),parts=p.operations.slice(0,-1);
 assert.ok(parts.length>1);assert.deepEqual(parts.flatMap(x=>x.args.p_rows),rows);
 assert.ok(parts.every(x=>Buffer.byteLength(P.canonical(x),'utf8')<=MAX_BYTES&&x.args.p_import===args.p_import));
 assert.equal(p.operations.at(-1).name,'finish_import');assert.equal(p.operations.at(-1).args.p_import,args.p_import);
 rows[0].inc='0';assert.equal(parts[0].args.p_rows[0].inc,'12345.67');
});
test('Ошибка последней строки и пустой пакет отклоняются до отправки; окончания без документов нет',()=>{
 assert.throws(()=>plan(input([])),{code:'EMPTY_IMPORT'});
 assert.throws(()=>plan(input([{num:'0001',inc:'1.00'},{num:'0002',note:'я'.repeat(20000)}])),{code:'IMPORT_ROW_TOO_LARGE',row:2});
 assert.throws(()=>plan(input([{num:'0001',inc:NaN}])),{code:'INVALID_NUMBER'});
});
test('Пачка на границе помещается в реальный подписанный шифрованный конверт Issues',async()=>{
 const p=plan(input(Array.from({length:500},(_,i)=>({num:String(i),kontr:'Поставщик '.repeat(8),inc:'100.01'}))));
 const broker=await P.brokerKeys(),identity=await P.identity(),profile={id:randomUUID(),epoch:1,...identity,readKey:randomBytes(32).toString('base64')},saved=new Map();
 const q=new Queue({store:'test',profile,brokerPublicKey:broker.publicKey,storage:{setItem:(k,v)=>saved.set(k,v)},send:async()=>1,readReceipt:async()=>null});
 for(const op of [p.operations[0],p.operations.at(-1)])await q.prepare(op);
 assert.ok([...saved.values()].every(v=>JSON.stringify(JSON.parse(v).envelope).length<=60000));
});
