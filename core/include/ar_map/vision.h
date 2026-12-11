#ifndef AR_MAP_VISION_H
#define AR_MAP_VISION_H
#include <stdint.h>
#include "ar_map/spatial.h"
#ifdef __cplusplus
extern "C" {
#endif
/* Per-frame image kernels of visual tracking (owner: Claude): pyramidal KLT
   with forward–backward check, affine template refinement, Shi–Tomasi corner
   detection, robust PnP refinement. Additive to ABI v1: no existing function
   or struct changes. Every call works on a whole frame (all tracks / all
   correspondences at once): one call across the JS↔WASM boundary per stage.

   Reference implementation: prototypes/visual-tracking/src/{klt,features,pnp}.ts.
   Same model, same operation order; results agree with the TypeScript to the
   last bit: besides sqrt, the only transcendental functions (hypot, and sin/cos
   of a small rotation step) are computed the way ECMAScript engines do.

   Images: grey float32, row-major, values 0..255. A pyramid is its levels
   concatenated (level 0 first) with dims[2*l] = width, dims[2*l+1] = height.
   All storage is caller-owned and flat. Functions return AR_INVALID for null
   or out-of-range input (nothing written) and AR_RANGE if work memory cannot
   be allocated (nothing written). */

/* Pyramidal Lucas–Kanade (inverse compositional, translation + brightness
   offset), then a backward track for the forward–backward check.
     pts[2n], guesses[2n]  start position in prev, initial position in next
     opts[5]               radius, iterations, max residual (grey), max FB (px; +inf disables), min eigen
     out[4n]               x, y, residual, fb   (as src/klt.ts trackPoints)
     ok[n]                 0/1 */
ar_status ar_klt_track(const float* prev, const int32_t* prev_dims, uint32_t prev_levels,
                       const float* next, const int32_t* next_dims, uint32_t next_levels,
                       uint32_t n, const double* pts, const double* guesses, const double* opts,
                       double* out, uint8_t* ok);

/* Doubles per affine template record for window half size r:
   [ok, bias, A(4), Hinv(49), T(n), SD(7n)] with n = (2r+1)². */
uint32_t ar_tpl_record_size(uint32_t r);

/* Build n templates (src/klt.ts AffineTemplate constructor) from image g at
   xy[2n] into records slab + slot[i] * ar_tpl_record_size(r). */
ar_status ar_tpl_init(const float* g, int32_t w, int32_t h, uint32_t r,
                      uint32_t n, const double* xy, double* slab, const int32_t* slot);

/* Align n templates to image g from xy[2n] (AffineTemplate.align): updates
   the records (warp, brightness), writes out[3n] = x, y, residual and ok[n].
   opts[2] = max residual, iterations. */
ar_status ar_tpl_align(const float* g, int32_t w, int32_t h, uint32_t r,
                       uint32_t n, const double* xy, double* slab, const int32_t* slot,
                       const double* opts, double* out, uint8_t* ok);

/* Shi–Tomasi score + best corner per free grid cell (src/features.ts
   detectCorners), sorted by score (stable).
     opts[5]     cell, radius, min score, border, max (0 = all)
     occupied    nullable, cols*rows with cols = ceil(w/cell), rows = ceil(h/cell)
     out[3*cap]  x, y, score; *n_out = count (≤ cap; AR_RANGE if cap < cols*rows) */
ar_status ar_corners_detect(const float* g, int32_t w, int32_t h, const double* opts,
                            const uint8_t* occupied, uint32_t cap, double* out, uint32_t* n_out);

/* Robust Gauss–Newton pose refinement (src/pnp.ts refinePose).
     K[4]        fx, fy, cx, cy
     X[3n], p[2n], wt[n]  map points, pixels, weights
     init[12]    cam_from_map R (9, row-major) then t (3)
     opts[3]     iterations, huber px, inlier px
     T_out[12], inliers[n], H_out[36] (information at the inliers)
     stats[4]    n inliers, rms px, conditioning, rel std at 1 px */
ar_status ar_pnp_refine(const double* K, uint32_t n, const double* X, const double* p, const double* wt,
                        const double* init, const double* opts,
                        double* T_out, uint8_t* inliers, double* H_out, double* stats);
#ifdef __cplusplus
}
#endif
#endif
