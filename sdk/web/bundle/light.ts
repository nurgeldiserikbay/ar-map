// Light entry of the bundle (dist/light.js): light estimate, environment SH and shadows,
// without the rest of the SDK, for game code that is always loaded.
export { LightEstimator, type LightEstimate, type LightEstimateOptions } from '../../../prototypes/visual-tracking/src/light-estimate.ts';
export { shBasis, shFromSamples, shEvaluate, shIrradiance, shToLeftHanded, type ShRgb } from '../../../prototypes/visual-tracking/src/light-sh.ts';
export { shadowSettings, floorShadow, boxCorners, type ShadowSettings, type ShadowOptions } from '../../../prototypes/visual-tracking/src/light-shadow.ts';
