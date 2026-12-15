// Internal entry point of ba.cpp for other core sources (not part of any ABI).
#ifndef AR_MAP_BA_INTERNAL_H
#define AR_MAP_BA_INTERNAL_H
#include <stddef.h>
#include <stdint.h>

#include "ar_map/spatial.h"

namespace ar_map_internal {

// Work memory of ba_solve_planes for a problem of this size (n_free: poses not fixed). Grows with every argument.
size_t ba_scratch_bytes(uint32_t n_poses, uint32_t n_points, uint32_t n_obs, uint32_t n_free);

// ar_ba_solve_planes in caller-owned work memory. Validates exactly as the public function (AR_INVALID, nothing
// written); then *need (if not null) receives the bytes required, and with scratch null or cap < *need it returns
// AR_RANGE without writing anything else. Otherwise it solves in scratch and allocates nothing.
ar_status ba_solve_planes(const double* K, uint32_t n_poses, double* poses, const uint8_t* pose_fixed, uint32_t n_points,
                          double* points, const uint8_t* point_fixed, uint32_t n_obs, const int32_t* obs_idx,
                          const double* obs_xy, uint32_t n_priors, const int32_t* prior_idx, const double* prior_rel,
                          uint32_t n_planes, const int32_t* plane_idx, const double* plane_nd, double sigma_px,
                          double huber_px, uint32_t iterations, double* stats, void* scratch, size_t cap, size_t* need);

}  // namespace ar_map_internal
#endif
