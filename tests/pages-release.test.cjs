// Публикация допускается только после проверок именно публикуемого коммита.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('Простой push не обходит ожидание CI перед публикацией Pages',()=>{
 const workflow=fs.readFileSync(path.join(__dirname,'../.github/workflows/pages.yml'),'utf8');
 assert.doesNotMatch(workflow,/^  push:/m);assert.match(workflow,/^  workflow_run:/m);
});
const {verify,allowedTrigger,REQUIRED}=require('../scripts/github/verify-pages-release.cjs');
const repo='fixture/sverka',sha='a'.repeat(40);
function fixture(){
 const run={id:100,workflow_id:5,head_sha:sha,head_branch:'main',head_repository:{full_name:repo},event:'push',status:'completed',conclusion:'success'};
 const jobs=REQUIRED.map(name=>({name,status:'completed',conclusion:'success'}));let refs=0,secondHead=sha;
 const f={run,jobs,extra:[],head:sha,read:async path=>{
  if(path==='/git/ref/heads/main')return {object:{sha:++refs===1?f.head:secondHead}};
  if(path==='/actions/workflows/ci.yml')return {id:5,state:'active'};
  if(path.startsWith('/actions/workflows/5/runs?'))return {workflow_runs:[run,...f.extra]};
  if(path.startsWith('/actions/runs/'))return {jobs};throw Error('Unexpected request');
 },changeHead:v=>{secondHead=v;}};return f;
}
test('Проверенный текущий коммит допускается после всех пяти заданий',async()=>{const f=fixture();assert.deepEqual(await verify({repository:repo,sha,read:f.read,runId:100}),{sha,runId:100});});
test('Отказ, незавершённый или пропущенный CI не допускаются',async()=>{for(const patch of [{conclusion:'failure'},{status:'in_progress',conclusion:null},{conclusion:'skipped'}]){const f=fixture();Object.assign(f.run,patch);await assert.rejects(verify({repository:repo,sha,read:f.read}),{code:'CI_NOT_VERIFIED'});}});
test('Другой коммит, ветка, репозиторий и PR не заменяют проверки основной ветки',async()=>{for(const patch of [{head_sha:'b'.repeat(40)},{head_branch:'other'},{head_repository:{full_name:'another/repo'}},{event:'pull_request'}]){const f=fixture();Object.assign(f.run,patch);await assert.rejects(verify({repository:repo,sha,read:f.read}),{code:'CI_NOT_VERIFIED'});}});
test('Старый успешный прогон не подменяет более новый отказ того же коммита',async()=>{const f=fixture();f.extra.push({...f.run,id:101,conclusion:'failure'});await assert.rejects(verify({repository:repo,sha,read:f.read}),{code:'CI_NOT_VERIFIED'});});
test('Успех общего задания без обязательной проверки не считается допуском',async()=>{for(const status of ['missing','skipped','failure']){const f=fixture();if(status==='missing')f.jobs.pop();else f.jobs[0].conclusion=status;await assert.rejects(verify({repository:repo,sha,read:f.read}),{code:'CI_REQUIRED_JOB_MISSING'});}});
test('Изменение main до или во время проверки останавливает публикацию',async()=>{for(const before of [true,false]){const f=fixture();if(before)f.head='b'.repeat(40);else f.changeHead('b'.repeat(40));await assert.rejects(verify({repository:repo,sha,read:f.read}),{code:'RELEASE_IS_NOT_MAIN'});}});
test('Событие чужого или неуспешного workflow не получает привилегированный запуск',()=>{const f=fixture();assert.equal(allowedTrigger('workflow_run',{workflow_run:f.run},repo),true);assert.equal(allowedTrigger('workflow_dispatch',{},repo),true);for(const patch of [{event:'pull_request'},{head_repository:{full_name:'another/repo'}},{conclusion:'failure'},{status:'in_progress'},{head_branch:'other'}])assert.equal(allowedTrigger('workflow_run',{workflow_run:{...f.run,...patch}},repo),false);assert.equal(allowedTrigger('push',{},repo),false);});
test('Конфигурация использует проверенный SHA, а не случайную вершину workflow_run',()=>{
 const {build}=require('../scripts/github/build-config.cjs');
 const env={SUPABASE_URL:'https://fixture.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',GITHUB_REPOSITORY:repo,GITHUB_SHA:'b'.repeat(40),SVERKA_CODE_SHA:sha};
 assert.match(build(env),/"CODE_VERSION":"aaaaaaaa"/);assert.throws(()=>build({...env,SVERKA_CODE_SHA:'invalid'}),/INVALID_RELEASE_SHA/);
});
