// Shared wiring for explicitly enabled Studio; absent or zero remains disabled.
import {verifyStudioRuntime} from './runtime-preflight.mjs';
import {studioTaskApi} from './task-api.mjs';
import {submitStudioCapture} from './upload.mjs';
import {studioReviewPayload} from './review-payload.mjs';
export async function studioAdapters({db,enabled,signedPolicy}){
 if(enabled===undefined||enabled==='0')return {};
 if(enabled!=='1')throw Error('INVALID_MAP_STUDIO_ENABLED');
 if(signedPolicy!=='1')throw Error('STUDIO_SIGNED_POLICY_REQUIRED');
 await verifyStudioRuntime(db);
 return Object.freeze({studioTasks:studioTaskApi,studioSubmit:submitStudioCapture,studioReview:studioReviewPayload});
}
