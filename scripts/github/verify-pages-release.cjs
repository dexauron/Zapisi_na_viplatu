// Только чтение метаданных GitHub. Непроверенный коммит не получает допуск к Pages.
'use strict';
const REQUIRED=['Интерфейс — синтаксис и состав сайта','База — миграции и тесты прав','Лёгкий обработчик — PostgreSQL и права','Серверные функции — типы и линтер','Поиск секретов (gitleaks)'];
const fail=code=>{throw Object.assign(Error(code),{code});};
function allowedTrigger(event,payload,repo){
 if(event==='workflow_dispatch')return true;
 const r=payload?.workflow_run;
 return event==='workflow_run'&&r?.event==='push'&&r.head_branch==='main'&&r.head_repository?.full_name===repo&&r.status==='completed'&&r.conclusion==='success';
}
async function verify({repository,sha,read,runId=null}){
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository||'')||!/^[a-f0-9]{40}$/.test(sha||'')||typeof read!=='function')fail('INVALID_RELEASE');
 const head=async()=>{if((await read('/git/ref/heads/main')).object?.sha!==sha)fail('RELEASE_IS_NOT_MAIN');};
 await head();
 const workflow=await read('/actions/workflows/ci.yml');
 if(!Number.isSafeInteger(workflow.id)||workflow.state!=='active')fail('CI_NOT_ACTIVE');
 const runs=(await read('/actions/workflows/'+workflow.id+'/runs?head_sha='+sha+'&event=push&per_page=100')).workflow_runs;
 if(!Array.isArray(runs))fail('CI_NOT_VERIFIED');
 const run=runs.filter(r=>r.head_sha===sha&&r.workflow_id===workflow.id&&r.event==='push'&&r.head_branch==='main'&&r.head_repository?.full_name===repository).sort((a,b)=>b.id-a.id)[0];
 if(!run||!Number.isSafeInteger(run.id)||run.status!=='completed'||run.conclusion!=='success'||runId!==null&&run.id!==runId)fail('CI_NOT_VERIFIED');
 const jobs=(await read('/actions/runs/'+run.id+'/jobs?filter=latest&per_page=100')).jobs;
 if(!Array.isArray(jobs)||REQUIRED.some(name=>!jobs.some(j=>j.name===name&&j.status==='completed'&&j.conclusion==='success')))fail('CI_REQUIRED_JOB_MISSING');
 await head();return {sha,runId:run.id};
}
async function main(){
 const fs=require('node:fs'),env=process.env,repository=env.GITHUB_REPOSITORY,sha=env.RELEASE_SHA;
 const payload=env.GITHUB_EVENT_PATH?JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH,'utf8')):{};
 if(!allowedTrigger(env.GITHUB_EVENT_NAME,payload,repository))fail('UNTRUSTED_RELEASE_TRIGGER');
 if(!env.GITHUB_TOKEN)fail('GITHUB_TOKEN_REQUIRED');
 const read=async path=>{
  const response=await fetch('https://api.github.com/repos/'+repository+path,{redirect:'error',signal:AbortSignal.timeout(30000),headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+env.GITHUB_TOKEN,'X-GitHub-Api-Version':'2022-11-28','User-Agent':'sverka-release-check'}});
  if(!response.ok)fail('GITHUB_'+response.status);return response.json();
 };
 const result=await verify({repository,sha,read,runId:env.GITHUB_EVENT_NAME==='workflow_run'?payload.workflow_run.id:null});
 if(env.GITHUB_OUTPUT)fs.appendFileSync(env.GITHUB_OUTPUT,'sha='+result.sha+'\n');
 console.log('Проверен коммит '+result.sha+'; CI '+result.runId+', все обязательные задания успешны');
}
if(require.main===module)main().catch(error=>{console.error(error.code||'RELEASE_CHECK_FAILED');process.exitCode=1;});
module.exports={verify,allowedTrigger,REQUIRED};
