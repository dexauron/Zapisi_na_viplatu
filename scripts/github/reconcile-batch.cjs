// Одна команда очереди, прежние SQL/RLS небольшими порциями, одна публикация результата.
'use strict';
const P=require('../../assets/github/protocol.js'),{execute,actorContext}=require('./postgres.cjs');
async function reconcileMany(db,actor,reps){
 if(!Array.isArray(reps)||reps.length<1||reps.length>5000||reps.some(id=>typeof id!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)))throw P.error('INVALID_ARGUMENTS');
 if(await actorContext(db,actor)!=='admin')throw P.error('ACCESS_DENIED');await db.query('reset role');
 const ids=[...new Set(reps)],result={orders:0,payouts_linked:0,payouts_reserved:0};
 for(let at=0;at<ids.length;at+=100){const part=await execute(db,actor,{type:'rpc',name:'reconcile',args:{p_reps:ids.slice(at,at+100)}});await db.query('reset role');for(const key of Object.keys(result))result[key]+=part[key]||0;}
 return result;
}
module.exports={reconcileMany};
