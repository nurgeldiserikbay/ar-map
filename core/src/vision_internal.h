// Internal entry points of vision.cpp for other core sources (not part of any ABI).
#ifndef AR_MAP_VISION_INTERNAL_H
#define AR_MAP_VISION_INTERNAL_H
#include <stdint.h>

#include "ar_map/spatial.h"

namespace ar_map_internal {

// ar_pnp_refine with caller-owned scratch: depths must hold n doubles (n ≥ 1). Same arguments,
// results and validation as ar_pnp_refine; it allocates nothing and never returns AR_RANGE.
ar_status pnp_refine(const double* K, uint32_t n, const double* X, const double* p, const double* wt, const double* init,
                     const double* opts, double* T_out, uint8_t* inliers, double* H_out, double* stats, double* depths);

}  // namespace ar_map_internal
#endif
