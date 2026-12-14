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
/* Cross covariance E[xi_A xi_B^T], row-major, not necessarily symmetric. */
typedef struct { double v[36]; } ar_cross6;
/* Pose-to-local-point cross covariance E[xi_pose delta_point^T], 6x3. */
typedef struct { double v[18]; } ar_cross63;
ar_status ar_cov_validate(const ar_cov6* c);
ar_status ar_cov_transform(const ar_pose* parent_from_old,const ar_cov6* c,ar_cov6* out);
ar_status ar_cov_compose_independent(const ar_pose* a,const ar_cov6* ca,const ar_cov6* cb,ar_cov6* out);
ar_status ar_cov_point(const ar_vec3* parent_point,const ar_cov6* c,ar_cov3* out);
/* Center-relative point uncertainty ellipsoid. Axes are columns of the
   row-major orthonormal right-handed basis; radii sorted descending.
   numerical_rank uses the existing relative 1e-12 cutoff; tiny positive
   modes are retained in radii. squared_radius is an explicit positive
   dimensionless multiplier (e.g. a caller-selected chi-square quantile).
   Gaussian coverage requires independently calibrated covariance and correct
   degrees of freedom; this function does not assert probability coverage.
   Degenerate eigenspaces have no unique orientation. Output unchanged on failure. */
typedef struct { double radii[3]; double axes[9]; uint32_t numerical_rank; } ar_ellipsoid3;
ar_status ar_cov_ellipsoid3(const ar_cov3* covariance,double squared_radius,ar_ellipsoid3* out);
/* Propagate local point and uncertain pose into parent coordinates.
   Pose is left tangent in parent, point covariance in local frame (m^2).
   Cross covariance is explicitly supplied (zero only for known independence).
   Validate joint PSD; output unchanged on failure. First-order only. */
ar_status ar_cov_point_correlated(const ar_pose* parent_from_local,const ar_vec3* local_point,const ar_cov6* pose_cov,const ar_cov3* point_cov,const ar_cross63* cross_cov,ar_cov3* out);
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
/* Known cross covariance; validate complete joint 12x12 PSD block.
   Composition: xi_A + Ad(A) xi_B. Innovation: xi_A - xi_B, same tangent.
   Cross covariance must use the stated tangent convention for each input. */
ar_status ar_cov_compose_correlated(const ar_pose* a,const ar_cov6* ca,const ar_cov6* cb,const ar_cross6* cross_cov,ar_cov6* out);
ar_status ar_cov_innovation_correlated(const ar_cov6* a,const ar_cov6* b,const ar_cross6* cross_cov,ar_cov6* out);
/* Predict fixed-tangent uncertainty from one baseline, not recursively from
   the previous prediction. Model xi(t)=xi0+t*b+independent diffusion.
   b is constant random bias rate (m/s, rad/s); cross is E[xi0 b^T].
   q_time is covariance per second, q_path per metre of travelled path.
   Elapsed seconds and total path length are nonnegative; no hidden defaults.
   Diffusion terms must be independent of each other and of baseline/bias.
   No frame change, correction, or physical calibration implied.
   Output unchanged on failure. */
ar_status ar_cov_predict_drift6(const ar_cov6* baseline,const ar_cov6* bias_rate,const ar_cross6* baseline_bias_cross,const ar_cov6* q_time,const ar_cov6* q_path,double elapsed_s,double path_m,ar_cov6* out);
/* Covariance intersection for two calibrated full-rank estimates expressed
   in the SAME linearized 6D tangent, common frame/revision/linearization.
   Explicit weight on A in [0,1]. Not SE(3) pose averaging; caller performs
   log/exp, relinearization, evidence identity and physical gating.
   Unknown covariance, singular marginals, and nonfinite values rejected.
   Both outputs unchanged on failure; caller supplies disjoint outputs. */
ar_status ar_cov_intersection6(const double mean_a[6],const ar_cov6* ca,const double mean_b[6],const ar_cov6* cb,double weight,double mean_out[6],ar_cov6* cov_out);
#ifdef __cplusplus
}
#endif
#endif
