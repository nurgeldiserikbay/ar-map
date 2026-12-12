import {open,constants} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {runLoad} from './load.mjs';
let f;
try{
 if(process.env.AR_MAP_DISPOSABLE_LOAD!=='YES'||process.argv.length!==3||!isAbsolute(process.argv[2]))throw Error();
 f=await open(process.argv[2],constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 const s=await f.stat();if(!s.isFile()||s.uid!==process.getuid()||(s.mode&0o777)!==0o600||s.size<1||s.size>1024*1024)throw Error();
 const b=Buffer.alloc(s.size+1);const {bytesRead}=await f.read(b,0,b.length,0);if(bytesRead!==s.size)throw Error();
 await f.close();f=null;
 const result=await runLoad(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(0,bytesRead))));
 console.log(JSON.stringify(result,null,2));if(result.failed||result.dropped)process.exitCode=2;
}catch{console.error('LOAD_TEST_FAILED_OR_INVALID_FIXTURE');process.exitCode=1}
finally{await f?.close()}
