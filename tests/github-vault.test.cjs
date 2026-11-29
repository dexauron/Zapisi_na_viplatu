'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const P=require('../assets/github/protocol.js'),V=require('../assets/github/vault.js');
const password='Вымышленная-фраза-ключей-123';
async function fixture(){const profile={id:randomUUID(),epoch:2,...await P.identity(),readKey:randomBytes(32).toString('base64'),role:'admin',token:'fictional-token-not-for-package'};return {profile,context:{store:'test',actor:profile.id,epoch:2}};}
test('Пакет хранит зашифрованные личные ключи, пароль и серверные права не попадают в экспорт',async()=>{
 const {profile,context}=await fixture(),e=await V.lock(profile,password,context.store),text=JSON.stringify(e);
 for(const secret of [password,profile.privateKey.d,profile.readKey,profile.token,'admin'])assert.ok(!text.includes(secret));
 const opened=await V.unlock(e,password,context);assert.equal(opened.privateKey.d,profile.privateKey.d);assert.equal(opened.readKey,profile.readKey);assert.equal(opened.role,undefined);
});
test('Чужой пользователь, магазин, эпоха, пароль и подмена шифртекста отвергаются',async()=>{
 const {profile,context}=await fixture(),e=await V.lock(profile,password,context.store);
 for(const change of [{actor:randomUUID()},{store:'other'},{epoch:3}])await assert.rejects(V.unlock(e,password,{...context,...change}),{code:'INVALID_PROFILE_PACKAGE'});
 await assert.rejects(V.unlock(e,'Другой-вымышленный-пароль',context),{code:'PROFILE_UNLOCK_FAILED'});
 const b=Buffer.from(e.ciphertext,'base64');b[0]^=1;await assert.rejects(V.unlock({...e,ciphertext:b.toString('base64')},password,context),{code:'PROFILE_UNLOCK_FAILED'});
});
test('Короткая фраза, несовпадающие ключи и произвольная стоимость KDF запрещены',async()=>{
 const {profile,context}=await fixture();await assert.rejects(V.lock(profile,'short',context.store),{code:'PASSWORD_LENGTH'});
 await assert.rejects(V.lock({...profile,publicKey:(await P.identity()).publicKey},password,context.store),{code:'INVALID_PROFILE'});
 const e=await V.lock(profile,password,context.store);await assert.rejects(V.unlock({...e,iterations:999999999},password,context),{code:'INVALID_PROFILE_PACKAGE'});
});
