#ifndef AR_MAP_UNCERTAINTY_H
#define AR_MAP_UNCERTAINTY_H
#include "ar_map/spatial.h"
#ifdef __cplusplus
extern "C" {
#endif
/* Row-major covariance, left SE(3) tangent [rho metres, phi radians].
   Unknown covariance is represented outside this ABI, never as zero.
   Output unchanged on failure. Caller explicitly guarantees independence
   for compose; correlated measurements must not use that function. */
typedef struct { double v[36]; } ar_cov6;
typedef struct { double v[9]; } ar_cov3;
ar_status ar_cov_validate(const ar_cov6* c);
ar_status ar_cov_transform(const ar_pose* parent_from_old,const ar_cov6* c,ar_cov6* out);
ar_status ar_cov_compose_independent(const ar_pose* a,const ar_cov6* ca,const ar_cov6* cb,ar_cov6* out);
ar_status ar_cov_point(const ar_vec3* parent_point,const ar_cov6* c,ar_cov3* out);
/* Full-rank innovation only; singular/ill-conditioned matrices rejected.
   Residual is supplied by caller in same tangent and revision. */
ar_status ar_cov_mahalanobis6(const ar_cov6* innovation,const double residual[6],double* out);
/* Rank-aware innovation only when caller independently knows observable
   subspace and rank. Numerical eigenvalue cutoff 1e-12 of max absolute
   covariance entry. Nullspace residual norm must be <= supplied tolerance
   in agreed tangent units. Unknown uncertainty is NOT a singular matrix.
   Rank zero rejected. No automatic acceptance or calibrated accuracy. */
ar_status ar_cov_mahalanobis_projected6(const ar_cov6* innovation,const double residual[6],uint32_t expected_rank,double nullspace_tol,double* out);
/* Covariance of inverse pose, expressed in the inverse parent frame. */
ar_status ar_cov_inverse(const ar_pose* pose,const ar_cov6* c,ar_cov6* out);
/* Basis-only transform diag(B,det(B)*B), axial rotation tangent. */
ar_status ar_cov_convert_basis(ar_basis from,ar_basis to,const ar_cov6* c,ar_cov6* out);
#ifdef __cplusplus
}
#endif
#endif
