import {setProjectQuota} from './quota-control.mjs';
import {readOverview} from './overview.mjs';
import {randomBytes} from 'node:crypto';
import {createDbPool} from '../src/postgres.mjs';
import {verifyControlLogin,executeControl} from '../src/project-onboarding.mjs';
import {createDeveloperConsole} from './console.mjs';
let pool,server,stopping=false;
async function stop(){if(stopping)return;stopping=true;const timer=setTimeout(()=>process.exit(1),10000);timer.unref();try{if(server?.listening)await new Promise(r=>server.close(r));await pool?.end();clearTimeout(timer)}catch{process.exitCode=1}}
process.once('SIGINT',stop);process.once('SIGTERM',stop);
try{
 // Require an interactive local terminal. Token must not enter service logs.
 if(!process.stdout.isTTY||!process.stdin.isTTY)throw Error('INTERACTIVE_TERMINAL_REQUIRED');
 const port=Number(process.env.DEVELOPER_CONSOLE_PORT??8787);
 if(!Number.isInteger(port)||port<1024||port>65535)throw Error('INVALID_PORT');
 pool=createDbPool(process.env.CONTROL_DATABASE_URL,{max:2});
 await verifyControlLogin(pool);
 const token=randomBytes(32).toString('base64url');
 server=await createDeveloperConsole({token,execute:r=>executeControl(pool,r),overview:r=>readOverview(pool,r),quota:r=>setProjectQuota(pool,r)});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)});
 console.log('Local developer console: http://127.0.0.1:'+port);
 console.log('Temporary operator token (do not share): '+token);
}catch{console.error('DEVELOPER_CONSOLE_START_FAILED');process.exitCode=1;await stop()}
