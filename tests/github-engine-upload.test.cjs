'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const P=require('../assets/github/protocol.js'),S=require('../assets/github/store.cjs');
const {command}=require('../scripts/github/engine.cjs');
test('Передача части атомарна и идемпотентна, не восстанавливает всю базу',async()=>{
 const store='stage_engine_fixture',key=randomBytes(32).toString('base64'),schemaHash='b'.repeat(64),id=randomUUID();
 const profile={...await P.identity(),id,kind:'staff',active:true,epoch:1,readKey:randomBytes(32).toString('base64')};
 const state={format:'sverka-snapshot-v2',store,schemaHash,revision:1,spec:[],sequences:{},chunks:{unchanged:{path:'kept'}},extra:{profiles:{[id]:profile},ledger:{}}};
 let head='a'.repeat(40),commits=0;const files=new Map([['data/v1/state.enc',await S.sealKey(state,key,{store,audience:'state',revision:1})]]);
 const repository={head:async()=>head,commit:async(base,changed)=>{assert.equal(base,head);commits++;for(const f of changed)files.set(f.path,f.envelope);head='c'.repeat(40);}};
 const body={format:P.FORMAT,store,actor:id,epoch:1,operationId:randomUUID(),issuedAt:new Date().toISOString(),operation:{type:'upload_part',uploadId:randomUUID(),hash:await P.hash({type:'rpc'}),index:0,total:1,data:'eA=='}};
 const signed=await P.sign(body,profile.privateKey),config={db:{query(){throw Error('SQL_NOT_ALLOWED_FOR_PART');}},repository,read:async p=>files.get(p),store,key,schemaHash};
 const result=await command(signed,config);assert.ok(result.result.ok);assert.equal(commits,1);
 const root=await S.openKey(files.get('data/v1/state.enc'),key,{store,audience:'state',revision:2});
 assert.deepEqual(root.chunks,state.chunks);assert.equal(Object.keys(root.extra.uploads).length,1);
 const duplicate=await command(signed,config);assert.ok(duplicate.duplicate);assert.equal(commits,1);
});
