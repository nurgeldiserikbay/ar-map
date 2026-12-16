// Operator-only synthetic session issuance. No listener, no arbitrary actor or remote endpoint.
import {readFileSync,writeFileSync,lstatSync,realpathSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {sign,randomUUID,createPublicKey} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const fail=()=>{throw Error('INVALID_LOCAL_OPERATOR_STATE')};
try{
 const [actor,out]=process.argv.slice(2),dir=process.env.AR_MAP_LOCAL_STATE_DIR;
 if(process.argv.length!==4||process.env.AR_MAP_LOCAL_SYNTHETIC_ONLY!=='YES'||process.env.AR_MAP_LOCAL_OPERATOR_SESSIONS!=='YES'||!['synthetic-owner','synthetic-reader','synthetic-outsider'].includes(actor)||!dir||!isAbsolute(dir)||realpathSync(dir)!==dir||!out||!isAbsolute(out))fail();
 const st=lstatSync(dir);if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o777)!==0o700)fail();
 function read(name){const p=join(dir,name),s=lstatSync(p);if(!s.isFile()||s.uid!==process.getuid()||(s.mode&0o077)!==0)fail();return readFileSync(p);}
 const project=read('project').toString().trim();if(!/^armap-local-[a-f0-9]{12}$/.test(project))fail();
 const key=read('test-signer.pem'),issuer=JSON.parse(read('issuer.json'));
 if(issuer.length!==1||issuer[0].projectId!=='local-demo'||issuer[0].issuer!=='local'||issuer[0].kid!=='demo'||issuer[0].publicKeyPem!==createPublicKey(key).export({type:'spki',format:'pem'}))fail();
 // Reserve destination before issuing to avoid accidental overwrites.
 writeFileSync(out,'',{flag:'wx',mode:0o600});
 const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url'),now=Math.floor(Date.now()/1000);
 const data=enc({alg:'EdDSA',typ:'ar-map+jwt',kid:'demo'})+'.'+enc({iss:'local',aud:'ar-map-session-v1',project:'local-demo',sub:actor,jti:randomUUID(),iat:now,exp:now+60});
 const assertion=data+'.'+sign(null,Buffer.from(data),key).toString('base64url');
 const code='let s="";for await(const c of process.stdin)s+=c;const r=await fetch("http://127.0.0.1:8081/v1/session/exchange",{method:"POST",headers:{"content-type":"application/json"},body:s,signal:AbortSignal.timeout(10000)});console.log(JSON.stringify({status:r.status,body:await r.json()}))';
 const result=JSON.parse(execFileSync('docker',['--context','default','exec','-i',project+'-identity-1','node','--input-type=module','-e',code],{input:JSON.stringify({assertion}),encoding:'utf8',timeout:15000,stdio:['pipe','pipe','ignore']}));
 if(result.status!==201||! /^[A-Za-z0-9_-]{43}$/.test(result.body.token)||!Number.isFinite(Date.parse(result.body.expiresAt)))fail();
 writeFileSync(out,JSON.stringify({actor,token:result.body.token,expiresAt:result.body.expiresAt})+'\n',{mode:0o600});
 console.log('LOCAL_TEST_SESSION_WRITTEN');
}catch{console.error('LOCAL_TEST_SESSION_FAILED');process.exitCode=1}
