// Личный пакет ключей: пароль остаётся на устройстве, серверные ключи сюда не входят.
// Упаковка ключей не выдаёт права: доверенный профиль отдельно утверждается владельцем.
(function(root){
'use strict';
const P=typeof module==='object'&&module.exports?require('./protocol.js'):root.SverkaGitProtocol;
const C=globalThis.crypto||(typeof require==='function'?require('node:crypto').webcrypto:null);
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const FORMAT='sverka.github.v1',ITERATIONS=600000,MAX_SIZE=16384;
function context(store,actor,epoch){
 if(!/^[a-zA-Z0-9_-]{1,80}$/.test(store||'')||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(actor||'')||!Number.isSafeInteger(epoch)||epoch<1)throw P.error('INVALID_PROFILE');
 return {format:FORMAT,store,audience:actor,revision:epoch};
}
async function key(password,salt){
 if(typeof password!=='string'||password.length<12||password.length>1024)throw P.error('PASSWORD_LENGTH');
 const material=await C.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
 return C.subtle.deriveKey({name:'PBKDF2',salt,iterations:ITERATIONS,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function validate(profile,store){
 const c=context(store,profile?.id,profile?.epoch);
 if(P.un64(profile.readKey,32).length!==32||!profile.privateKey||!profile.publicKey)throw P.error('INVALID_PROFILE');
 const body={format:P.FORMAT,store,actor:profile.id,epoch:profile.epoch,operationId:C.randomUUID(),issuedAt:new Date().toISOString(),operation:{type:'key_check'}};
 try{await P.verify(await P.sign(body,profile.privateKey),{...profile,active:true},store);}catch{throw P.error('INVALID_PROFILE');}
 return c;
}
async function lock(profile,password,store){
 const c=await validate(profile,store),salt=C.getRandomValues(new Uint8Array(16)),iv=C.getRandomValues(new Uint8Array(12));
 // Роль, токены GitHub и мастер-ключ не принимаются и не копируются в пакет.
 const value={id:profile.id,epoch:profile.epoch,privateKey:profile.privateKey,publicKey:profile.publicKey,readKey:profile.readKey};
 const bytes=encoder.encode(P.canonical(value));if(bytes.length>MAX_SIZE)throw P.error('INVALID_PROFILE');
 const ciphertext=await C.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(P.canonical(c))},await key(password,salt),bytes);
 return {...c,alg:'AES-256-GCM',kdf:'PBKDF2-SHA256',iterations:ITERATIONS,salt:P.b64(salt),iv:P.b64(iv),ciphertext:P.b64(ciphertext)};
}
async function unlock(envelope,password,expected){
 const modern=context(expected?.store,expected?.actor,expected?.epoch),legacy=envelope?.format==='sverka-profile-v1';
 const c=legacy?{format:'sverka-profile-v1',store:expected.store,actor:expected.actor,epoch:expected.epoch}:modern;
 const fields=legacy?'actor,alg,ciphertext,epoch,format,iterations,iv,kdf,salt,store':'alg,audience,ciphertext,format,iterations,iv,kdf,revision,salt,store';
 if(!envelope||Object.keys(envelope).sort().join(',')!==fields||Object.keys(c).some(k=>envelope[k]!==c[k])||envelope.alg!=='AES-256-GCM'||envelope.kdf!=='PBKDF2-SHA256'||envelope.iterations!==ITERATIONS)throw P.error('INVALID_PROFILE_PACKAGE');
 const salt=P.un64(envelope.salt,16),iv=P.un64(envelope.iv,12),ciphertext=P.un64(envelope.ciphertext,MAX_SIZE+16);
 if(salt.length!==16||iv.length!==12||ciphertext.length<16)throw P.error('INVALID_PROFILE_PACKAGE');
 const derived=await key(password,salt);let value;
 try{value=JSON.parse(decoder.decode(await C.subtle.decrypt({name:'AES-GCM',iv,additionalData:encoder.encode(P.canonical(c))},derived,ciphertext)));}
 catch{throw P.error('PROFILE_UNLOCK_FAILED');}
 if(value.id!==expected.actor||value.epoch!==expected.epoch||Object.keys(value).sort().join(',')!=='epoch,id,privateKey,publicKey,readKey')throw P.error('INVALID_PROFILE_PACKAGE');
 await validate(value,c.store);return value;
}
const api={lock,unlock};
if(typeof module==='object'&&module.exports)module.exports=api;else root.SverkaGitVault=api;
})(typeof window==='object'?window:globalThis);
