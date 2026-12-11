#ifndef AR_MAP_BA_H
#define AR_MAP_BA_H
#include <stdint.h>
#include "ar_map/spatial.h"
#ifdef __cplusplus
extern "C" {
#endif
/* Local bundle adjustment over a small keyframe window with optional gyroscope
   priors on relative rotations (visual tracking, owner: Claude). Additive to
   ABI v1: no existing function or struct changes.

   Reference implementation: prototypes/visual-tracking/src/ba.ts. Same model,
   same operation order, results agree to floating-point rounding.

   Layout (caller-owned, flat):
     K[4]            fx, fy, cx, cy (pixels)
     poses[12*n]     cam_from_map, R row-major (9) then t (3); updated in place
     pose_fixed[n]   0 = free, otherwise fixed
     points[3*m]     map points; updated in place
     point_fixed[m]
     obs_idx[2*k]    (pose, point) per observation
     obs_xy[2*k]     observed pixel (x, y)
     prior_idx[2*q]  (i, j) per gyroscope prior
     prior_rel[10*q] rel = R_j · R_iᵀ (9, row-major) then 1σ in rad
     stats[4]        out: cost0, cost, iterations, outliers
   Returns AR_INVALID for null/out-of-range input (nothing written), AR_RANGE
   if the work memory cannot be allocated (nothing written). */
ar_status ar_ba_solve(const double* K, uint32_t n_poses, double* poses, const uint8_t* pose_fixed,
                      uint32_t n_points, double* points, const uint8_t* point_fixed,
                      uint32_t n_obs, const int32_t* obs_idx, const double* obs_xy,
                      uint32_t n_priors, const int32_t* prior_idx, const double* prior_rel,
                      double sigma_px, double huber_px, uint32_t iterations, double* stats);
#ifdef __cplusplus
}
#endif
#endif
