'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID,randomBytes}=require('node:crypto');
const P=require('../assets/github/protocol.js'),A=require('../assets/github/access.js');
const bcrypt=require('../vendor/bcrypt.js');
test('Старый bcrypt-пароль открывает собственный пакет; хеш и пароль не публикуются',async()=>{
 const profile={id:randomUUID(),epoch:1,...await P.identity(),readKey:randomBytes(32).toString('base64')};
 const password='Вымышленный пароль 123',hash=await bcrypt.hash(password,10),e=await A.lock(profile,hash,'access_fixture');
 assert.ok(!JSON.stringify(e).includes(hash));assert.ok(!JSON.stringify(e).includes(password));
 const expected={store:'access_fixture',actor:profile.id,epoch:1};
 assert.deepEqual(await A.unlock(e,password,expected),profile);
 await assert.rejects(A.unlock(e,'Другой пароль',expected),{code:'PROFILE_UNLOCK_FAILED'});
 await assert.rejects(A.unlock({...e,bcryptSalt:e.bcryptSalt.slice(0,28)+'!'},password,expected),{code:'INVALID_PROFILE_PACKAGE'});
 await assert.rejects(A.unlock(e,password,{...expected,actor:randomUUID()}),{code:'PROFILE_UNLOCK_FAILED'});
});
test('Пути прежних ссылок и refresh скрывают токен и разделены по назначению',async()=>{
 const token='f'.repeat(36),paths=await Promise.all(['link','shared','refresh'].map(k=>A.path('fixture',k,token)));
 assert.equal(new Set(paths).size,3);assert.ok(paths.every(p=>!p.includes(token)));
 await assert.rejects(A.path('fixture','state',token),{code:'INVALID_ACCESS'});
});
