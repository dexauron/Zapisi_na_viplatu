// Совместимость прежних паролей: bcrypt-хеш служит секретом шифрования и не публикуется.
(function(root){
'use strict';
const node=typeof module==='object'&&module.exports;
const P=node?require('./protocol.js'):root.SverkaGitProtocol;
const V=node?require('./vault.js'):root.SverkaGitVault;
const B=node?require('../../vendor/bcrypt.js'):(root.bcrypt||root.dcodeIO?.bcrypt);
const FORMAT='sverka.github.bcrypt.v1';
function validate(envelope){
 if(!envelope||envelope.format!==FORMAT||envelope.kdf!=='BCRYPT-PBKDF2-SHA256'||!/^\$2[aby]\$(?:0[6-9]|1[0-4])\$[./A-Za-z0-9]{22}$/.test(envelope.bcryptSalt||''))throw P.error('INVALID_PROFILE_PACKAGE');
 const {bcryptSalt,...rest}=envelope;
 return {...rest,format:'sverka.github.v1',kdf:'PBKDF2-SHA256'};
}
async function lock(profile,passwordHash,store){
 if(!/^\$2[aby]\$(?:0[6-9]|1[0-4])\$[./A-Za-z0-9]{53}$/.test(passwordHash||''))throw P.error('UNSUPPORTED_PASSWORD_HASH');
 return {...await V.lock(profile,passwordHash,store),format:FORMAT,kdf:'BCRYPT-PBKDF2-SHA256',bcryptSalt:passwordHash.slice(0,29)};
}
async function unlock(envelope,password,expected){
 const inner=validate(envelope);
 if(!B)throw P.error('READ_UNAVAILABLE');
 if(typeof password!=='string'||password.length>1024)throw P.error('PROFILE_UNLOCK_FAILED');
 try{return await V.unlock(inner,await B.hash(password,envelope.bcryptSalt),expected);}catch{throw P.error('PROFILE_UNLOCK_FAILED');}
}
async function path(store,kind,secret){
 if(!['link','shared','refresh'].includes(kind)||typeof secret!=='string'||!secret||secret.length>4096)throw P.error('INVALID_ACCESS');
 const hash=await P.hash({purpose:'sverka-access-v1',store,kind,secret});
 return 'data/v1/access/'+kind+'_'+hash.replaceAll('+','-').replaceAll('/','_').replaceAll('=','')+'.enc';
}
const api={FORMAT,validate,lock,unlock,path};
if(node)module.exports=api;else root.SverkaGitAccess=api;
})(typeof window==='object'?window:globalThis);
