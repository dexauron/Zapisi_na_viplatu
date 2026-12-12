// Публичная конфигурация Pages; секреты сюда не попадают.
'use strict';
function build(env=process.env){
 const url=String(env.SUPABASE_URL||'').replace(/\s/g,'').replace(/\/rest\/v1\/?$/,'').replace(/\/+$/,''),key=String(env.SUPABASE_PUBLISHABLE_KEY||'').replace(/\s/g,'');
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))throw Error('INVALID_SUPABASE_PUBLIC_CONFIG');
 const mode=env.SVERKA_STORAGE_MODE==='github'?'github':'supabase',store=env.SVERKA_STORE||'';
 if(store&&!/^[A-Za-z0-9_-]{1,80}$/.test(store)||mode==='github'&&!store)throw Error('INVALID_STORE');
 const repo=env.GITHUB_REPOSITORY;if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo||''))throw Error('INVALID_REPOSITORY');
 if(env.SVERKA_CODE_SHA&&!/^[a-f0-9]{40}$/.test(env.SVERKA_CODE_SHA))throw Error('INVALID_RELEASE_SHA');
 const config={SUPABASE_URL:url,SUPABASE_KEY:key,STORAGE_MODE:mode,GITHUB_STORE:store,GITHUB_REPO:repo,CODE_VERSION:(env.SVERKA_CODE_SHA||env.GITHUB_SHA||'local').slice(0,8)};
 return 'window.APP_CONFIG='+JSON.stringify(config)+';\n'+"if(window.APP_CONFIG.GITHUB_STORE&&new URLSearchParams(location.search).get('storage')==='github-preview'){window.APP_CONFIG.STORAGE_MODE='github';window.APP_CONFIG.GITHUB_PREVIEW=true;}\n";
}
if(require.main===module){try{process.stdout.write(build());}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={build};
