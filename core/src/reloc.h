// Relocalisation pieces for the native tracker (internal; not part of any ABI): brief256-v1 descriptors
// (prototypes/visual-tracking/src/descriptor.ts, golden vectors tests/contracts/brief256-v1.json), brute-force
// matching with ratio test and cross check, Grunert P3P in RANSAC (src/pnp.ts ransacPnP). Nothing here allocates.
#ifndef AR_MAP_RELOC_H
#define AR_MAP_RELOC_H
#include <stddef.h>
#include <stdint.h>

namespace ar_map_internal {

constexpr int kDescWords = 8;  // 256 bits
constexpr int kPatchRadius = 15;

// blur121 applied twice (image.ts): src → out, tmp is w·h floats of scratch; out may not alias src.
void blur121x2(const float* src, int w, int h, float* out, float* tmp);

bool can_describe(int w, int h, double x, double y);
// Rotated BRIEF at (x, y) of a pre-blurred image; caller checks can_describe.
void describe(const float* g, int w, int h, double x, double y, uint32_t out[kDescWords]);
double orientation(const float* g, int w, double x, double y);
// descriptor.ts describeAffine / canDescribeAffine: the BRIEF pattern mapped through A = [a, b, c, d] (pattern offset
// (u, v) → pixel offset (a·u + b·v, c·u + d·v)) instead of the orientation (plane-rectified descriptors).
void describe_affine(const float* g, int w, int h, double x, double y, const double* A, uint32_t out[kDescWords]);
bool can_describe_affine(int w, int h, double x, double y, const double* A);
// Hamming distance between describe_affine(...) and ref, word by word; stops once it exceeds bound (the value
// returned is then only known to be > bound).
int affine_distance(const float* g, int w, int h, double x, double y, const double* A, const uint32_t* ref, int bound);

int hamming(const uint32_t* a, const uint32_t* b);

struct DescMatch {
  int32_t q, t, dist;
};
// descriptor.ts matchDescriptors. Scratch: 3·nq + 2·nt int32. Returns the number of matches written (≤ nq).
uint32_t match_descriptors(const uint32_t* query, uint32_t nq, const uint32_t* train, uint32_t nt, int max_dist, double ratio,
                           int32_t* scratch, DescMatch* out);

// mulberry32, as the TypeScript tracker's rng.
struct Rng {
  uint32_t a;
  double next();
};

// pnp.ts ransacPnP: P3P + RANSAC, then the robust refinement on all correspondences from the best hypothesis.
// X[3n], p[2n]; scratch: depths[n], inl[n], bearings[3n]. On success T (cam_from_map) and the refinement's stats
// (n inliers, rms, conditioning, rel std at 1 px), inliers in inl.
bool ransac_pnp(const double* K, uint32_t n, const double* X, const double* p, const double* w, double threshold_px,
                uint32_t max_iterations, uint32_t min_inliers, Rng& rng, double* T, double* stats, uint8_t* inl,
                double* depths, double* bearings);

// pnp.ts alternativePose: another, clearly different pose (≥ 8 % of `range` or ≥ 0.1 rad from T) that holds 60 % of the
// points within 4 px, best of 150 P3P samples. Scratch: bearings[3n]. False when there is none.
bool alternative_pose(const double* K, uint32_t n, const double* X, const double* p, const double* T, double range, Rng& rng,
                      double* out, double* bearings);

}  // namespace ar_map_internal
#endif
