import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {open,mkdir,rename,unlink,lstat,realpath} from 'node:fs/promises';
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
export async function createFileBlobCache(root){
 if(typeof root!=='string'||!isAbsolute(root))throw Error('INVALID_CACHE_ROOT');
 await mkdir(root,{recursive:true,mode:0o700});
 const st=await lstat(root);
 if(!st.isDirectory()||st.isSymbolicLink()||(process.platform!=='win32'&&(st.mode&0o077)!==0))throw Error('UNSAFE_CACHE_ROOT');
 const dir=await realpath(root);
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
   const file=join(dir,fileBlobKey(meta));if(!validBlob(bytes,meta))throw Error('BLOB_INTEGRITY');
   const tmp=join(dir,'.tmp-'+randomUUID());let fd;
   try{
    fd=await open(tmp,'wx',0o600);await fd.writeFile(bytes);await fd.close();fd=undefined;
    // Atomic replacement: a concurrent reader sees a complete old or new file.
    await rename(tmp,file);
   }finally{await fd?.close();await unlink(tmp).catch(()=>{})}
  }
 });
}
