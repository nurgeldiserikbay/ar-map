import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {open,mkdir,rename,unlink,lstat,realpath,readdir} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {MAX_MAP_BYTES} from '../../contracts/map-v1.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x);
const digest=x=>createHash('sha256').update(x).digest('hex');
export function validBlob(bytes,meta){
 return Buffer.isBuffer(bytes)&&bytes.length===meta.bytes&&bytes.length>0&&bytes.length<=MAX_MAP_BYTES&&digest(bytes)===meta.digest;
}
export function fileBlobKey(meta){
 if(![meta.spaceId,meta.mapId,meta.revision_id].every(id)||!/^[0-9a-f]{64}$/.test(meta.digest)||!Number.isInteger(meta.bytes)||meta.bytes<1||meta.bytes>MAX_MAP_BYTES)throw Error('INVALID_BLOB_METADATA');
 // No cross-space deduplication; neither raw IDs nor input paths reach filesystem.
 return digest(JSON.stringify([meta.spaceId,meta.mapId,meta.revision_id,meta.digest]));
}
export async function createFileBlobCache(root,{maxBytes=256*1024*1024,maxEntries=1024}={}){
 if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>16*1024*1024*1024||!Number.isSafeInteger(maxEntries)||maxEntries<1||maxEntries>10000)throw Error('INVALID_CACHE_BUDGET');
 if(typeof root!=='string'||!isAbsolute(root))throw Error('INVALID_CACHE_ROOT');
 await mkdir(root,{recursive:true,mode:0o700});
 const st=await lstat(root);
 if(!st.isDirectory()||st.isSymbolicLink()||(process.platform!=='win32'&&(st.mode&0o077)!==0))throw Error('UNSAFE_CACHE_ROOT');
 const dir=await realpath(root);
 // One exclusive writer process per directory; serialize writes, never queue unbounded buffers.
 let writing=false;
 async function prune(incoming=0,key=null){
  const entries=[];let total=0;
  for(const name of await readdir(dir)){
   if(!/^[0-9a-f]{64}$/.test(name))continue;
   const s=await lstat(join(dir,name));
   if(!s.isFile()||s.isSymbolicLink())throw Error('UNSAFE_CACHE_ENTRY');
   entries.push({name,size:s.size,mtime:s.mtimeMs});total+=s.size;
  }
  entries.sort((a,b)=>a.mtime-b.mtime||a.name.localeCompare(b.name));
  let count=entries.length;
  // Remove the prior entry before writing so temporary bytes also fit the logical budget.
  if(key){const existing=entries.find(e=>e.name===key);if(existing){await unlink(join(dir,key));total-=existing.size;count--;entries.splice(entries.indexOf(existing),1);}}
  while(total+incoming>maxBytes||count+(key?1:0)>maxEntries){
   const e=entries.shift();if(!e)throw Error('CACHE_BUDGET_EXCEEDED');
   await unlink(join(dir,e.name));total-=e.size;count--;
  }
 }
 // A dedicated cache directory may contain crash leftovers; never follow links.
 for(const name of await readdir(dir))if(/^\.tmp-[0-9a-f-]{36}$/.test(name)){const s=await lstat(join(dir,name));if(!s.isFile()||s.isSymbolicLink())throw Error('UNSAFE_CACHE_ENTRY');await unlink(join(dir,name));}
 await prune();
 return Object.freeze({
  async get(meta){
   const file=join(dir,fileBlobKey(meta));let fd;
   try{
    fd=await open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
    const stat=await fd.stat();if(!stat.isFile()||stat.size!==meta.bytes)return null;
    const b=Buffer.alloc(meta.bytes+1);let at=0;
    while(at<b.length){const {bytesRead}=await fd.read(b,at,b.length-at,at);if(!bytesRead)break;at+=bytesRead}
    if(at!==meta.bytes)return null;
    const value=b.subarray(0,at);return validBlob(value,meta)?value:null;
   }catch{return null}finally{await fd?.close()}
  },
  async put(meta,bytes){
   const key=fileBlobKey(meta),file=join(dir,key);if(!validBlob(bytes,meta))throw Error('BLOB_INTEGRITY');
   if(bytes.length>maxBytes||writing)return;
   writing=true;
   const tmp=join(dir,'.tmp-'+randomUUID());let fd;
   try{
    await prune(bytes.length,key);
    fd=await open(tmp,'wx',0o600);await fd.writeFile(bytes);await fd.close();fd=undefined;
    // Atomic replacement: a concurrent reader sees a complete old or new file.
    await rename(tmp,file);
   }finally{try{await fd?.close();}finally{try{await unlink(tmp).catch(()=>{});}finally{writing=false;}}}
  }
 });
}
