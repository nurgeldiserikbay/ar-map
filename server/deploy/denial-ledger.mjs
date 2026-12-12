import {readFile,writeFile,lstat} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {createDbPool} from '../src/postgres.mjs';
import {parseStrictJson} from '../src/ingestion.mjs';
const [action,path]=process.argv.slice(2);
let db;
try{
 if(!['export','replay'].includes(action)||!path||!isAbsolute(path)||process.argv.length!==4)throw Error('INVALID_ARGUMENT');
 db=createDbPool(process.env.RECOVERY_DATABASE_URL,{max:1});
 if(action==='export'){
  const r=await db.query('SELECT ar_map.recovery_denials() AS ledger');
  if(r.rows.length!==1||r.rows[0].ledger?.schema!==1)throw Error('INVALID_LEDGER');
  const bytes=Buffer.from(JSON.stringify(r.rows[0].ledger));
  if(bytes.length>10*1024*1024)throw Error('LEDGER_LIMIT');
  parseStrictJson(bytes); // Never export a file that exceeds the replay parser budget.
  await writeFile(path,bytes,{flag:'wx',mode:0o600});
  console.log('DENIAL_LEDGER_EXPORTED');
 }else{
  if(process.env.AR_MAP_RESTORE_ISOLATED!=='YES'||process.env.AR_MAP_EXTERNAL_COPIES_VERIFIED!=='YES')throw Error('UNVERIFIED_RESTORE');
  const st=await lstat(path);
  if(!st.isFile()||st.isSymbolicLink()||st.size>10*1024*1024)throw Error('INVALID_LEDGER_FILE');
  const ledger=parseStrictJson(await readFile(path));
  const result=await db.query('SELECT ar_map.recovery_replay($1::jsonb,$2) AS replayed',[JSON.stringify(ledger),true]);
  if(result.rows.length!==1||!Number.isInteger(result.rows[0].replayed))throw Error('REPLAY_FAILED');
  console.log('DENIAL_LEDGER_REPLAYED');
 }
}catch{console.error('AR_MAP_RECOVERY_FAILED');process.exitCode=1}
finally{await db?.end()}
