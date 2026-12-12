// Local trusted administrative CLI. Input from stdin; never echo policy/IDs.
import {createDbPool} from '../src/postgres.mjs';
import {parseStrictJson} from '../src/ingestion.mjs';
import {controlOperation,executeControl} from '../src/project-onboarding.mjs';
const safe=new Set(['INVALID_CONTROL_REQUEST','UNSAFE_CONTROL_LOGIN','CONTROL_CONFLICT','CONTROL_DENIED','CONTROL_RETRYABLE','CONTROL_FAILED']);
let db;
try{
 const dry=process.argv.length===3&&process.argv[2]==='--dry-run';
 if(process.argv.length!==2&&!dry)throw Error('INVALID_CONTROL_REQUEST');
 const chunks=[];let n=0;
 for await(const b of process.stdin){n+=b.length;if(n>4096)throw Error('INVALID_CONTROL_REQUEST');chunks.push(b)}
 const request=parseStrictJson(Buffer.concat(chunks,n));
 controlOperation(request);
 if(dry){console.log(JSON.stringify({status:'validated',action:request.action}))}
 else{
  db=createDbPool(process.env.CONTROL_DATABASE_URL,{max:1});
  console.log(JSON.stringify(await executeControl(db,request)));
 }
}catch(e){console.error(safe.has(e?.message)?e.message:'CONTROL_FAILED');process.exitCode=1}
finally{await db?.end()}
