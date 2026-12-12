export const SCHEMA_VERSION=19;
// One shared in-flight probe, short success TTL, no unbounded probe backlog.
// DB pool already has connection, statement and client query deadlines.
export function createReadiness({db,now=()=>performance.now(),timeoutMs=2000,ttlMs=1000}){
 if(!db||typeof db.query!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||!Number.isInteger(ttlMs)||ttlMs<0)throw Error('INVALID_READINESS');
 let pending,validUntil=-Infinity,stopping=false;
 return Object.freeze({
  stop(){stopping=true;validUntil=-Infinity},
  async check(){
   if(stopping)return false;
   if(now()<validUntil)return true;
   if(!pending){
    const job=Promise.resolve().then(()=>db.query('SELECT ar_map.runtime_schema_version() AS version'));
    pending=job.then(r=>!stopping&&r.rows?.length===1&&r.rows[0].version===SCHEMA_VERSION,()=>false).then(ok=>{if(ok)validUntil=now()+ttlMs;return ok}).finally(()=>{pending=undefined});
   }
   let timer;
   try{return !stopping&&await Promise.race([pending,new Promise(r=>{timer=setTimeout(()=>r(false),timeoutMs)})])&&!stopping}
   finally{clearTimeout(timer)}
  }
 });
}
