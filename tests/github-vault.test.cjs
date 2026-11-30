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

test('Личный пакет совместим с проверенным форматом публикации и серверным чтением',async()=>{
 const S=require('../assets/github/store.cjs'),{profile,context}=await fixture();
 const e=await V.lock(profile,password,context.store);
 const value=await S.open(e,password,{store:context.store,audience:profile.id,revision:profile.epoch});
 assert.equal(value.id,profile.id);assert.equal(value.privateKey.d,profile.privateKey.d);
 const fromWorker=await S.seal({id:profile.id,epoch:profile.epoch,privateKey:profile.privateKey,publicKey:profile.publicKey,readKey:profile.readKey},password,{store:context.store,audience:profile.id,revision:profile.epoch});
 assert.equal((await V.unlock(fromWorker,password,context)).readKey,profile.readKey);
});

test('Предыдущий экспериментальный формат пакета открывается без замены ключей',async()=>{
 const {webcrypto:C}=require('node:crypto'),{profile,context}=await fixture();
 const c={format:'sverka-profile-v1',store:context.store,actor:profile.id,epoch:profile.epoch},salt=randomBytes(16),iv=randomBytes(12);
 const material=await C.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']);
 const key=await C.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt']);
 const value={id:profile.id,epoch:profile.epoch,privateKey:profile.privateKey,publicKey:profile.publicKey,readKey:profile.readKey};
 const bytes=await C.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(P.canonical(c))},key,new TextEncoder().encode(P.canonical(value)));
 const envelope={...c,alg:'AES-256-GCM',kdf:'PBKDF2-SHA256',iterations:600000,salt:P.b64(salt),iv:P.b64(iv),ciphertext:P.b64(bytes)};
 assert.equal((await V.unlock(envelope,password,context)).privateKey.d,profile.privateKey.d);
});
