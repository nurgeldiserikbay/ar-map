// Internal entry points of vision.cpp for other core sources (not part of any ABI).
#ifndef AR_MAP_VISION_INTERNAL_H
#define AR_MAP_VISION_INTERNAL_H
#include <stddef.h>
#include <stdint.h>

#include "ar_map/spatial.h"

namespace ar_map_internal {

// ar_pnp_refine with caller-owned scratch: depths must hold n doubles (n ≥ 1). Same arguments,
// results and validation as ar_pnp_refine; it allocates nothing and never returns AR_RANGE.
ar_status pnp_refine(const double* K, uint32_t n, const double* X, const double* p, const double* wt, const double* init,
                     const double* opts, double* T_out, uint8_t* inliers, double* H_out, double* stats, double* depths);

// ar_klt_track with caller-owned scratch: buf must hold 3 (2r+1)² doubles for the window radius r = opts[0].
ar_status klt_track(const float* prev, const int32_t* prev_dims, uint32_t prev_levels, const float* next,
                    const int32_t* next_dims, uint32_t next_levels, uint32_t n, const double* pts, const double* guesses,
                    const double* opts, double* out, uint8_t* ok, double* buf);

// ar_corners_detect with caller-owned scratch of corners_scratch_bytes(w, h, opts[0]) bytes (8-byte aligned).
size_t corners_scratch_bytes(int32_t w, int32_t h, int cell);
ar_status corners_detect(const float* g, int32_t w, int32_t h, const double* opts, const uint8_t* occupied, uint32_t cap,
                         double* out, uint32_t* n_out, void* scratch);

}  // namespace ar_map_internal
#endif
