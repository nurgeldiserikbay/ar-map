// Configuration only. Never print image credentials or service secrets.
import {validateEnvironment} from '../staging/preflight.mjs';
export function validateMonitoring(e){
 const c=validateEnvironment(e);
 if(c.environment!=='staging')throw Error('STAGING_ONLY');
 const image=e.AR_MAP_PROMETHEUS_IMAGE;
 if(typeof image!=='string'||/\s/.test(image)||!/^([a-z0-9][a-z0-9.:-]*\/)+[a-z0-9][a-z0-9._/-]*@sha256:[a-f0-9]{64}$/.test(image)||image.endsWith('0'.repeat(64))||image.includes('.invalid/'))throw Error('INVALID_PROMETHEUS_IMAGE');
 return c;
}
try{validateMonitoring(process.env);console.log('MONITORING_CONFIG_VALIDATED')}catch{console.error('MONITORING_CONFIG_INVALID');process.exitCode=1}
