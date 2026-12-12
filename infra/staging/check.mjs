import {validateEnvironment} from './preflight.mjs';
try{const x=validateEnvironment(process.env);if(x.environment==='production')throw Error('PRODUCTION_REQUIRES_SEPARATE_ACCEPTANCE');console.log('STAGING_CONFIG_VALIDATED')}
catch(e){console.error(/^(INVALID_[A-Z_]+|PRODUCTION_REQUIRES_SEPARATE_ACCEPTANCE)$/.test(e?.message)?e.message:'INVALID_CONFIGURATION');process.exitCode=1}
