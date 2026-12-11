#ifndef AR_MAP_SPATIAL_H
#define AR_MAP_SPATIAL_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
/* ABI v1: fixed-layout POD, caller-owned storage; metres, quaternion xyzw.
   All operations return status; outputs unchanged on failure; null invalid.
   Basis-only conversions assume geographic alignment, never infer north. */
typedef struct { double x,y,z; } ar_vec3;
typedef struct { double x,y,z,w; } ar_quat;
typedef struct { ar_vec3 t; ar_quat q; } ar_pose;
typedef enum { AR_OK=0, AR_INVALID=1, AR_RANGE=2 } ar_status;
typedef enum { AR_LOCAL=1, AR_ENU=2, AR_UNITY=3 } ar_basis;
uint32_t ar_abi_version(void);
ar_status ar_apply(const ar_pose* pose,const ar_vec3* point,ar_vec3* out);
ar_status ar_compose(const ar_pose* parent,const ar_pose* child,ar_pose* out);
ar_status ar_inverse(const ar_pose* pose,ar_pose* out);
ar_status ar_convert_point(ar_basis from,ar_basis to,const ar_vec3* point,ar_vec3* out);
ar_status ar_convert_pose(ar_basis from,ar_basis to,const ar_pose* pose,ar_pose* out);
ar_status ar_lla_to_ecef(double lat_deg,double lon_deg,double height_m,ar_vec3* out);
ar_status ar_ecef_to_enu(double lat_deg,double lon_deg,double height_m,const ar_vec3* ecef,ar_vec3* out);
#ifdef __cplusplus
}
#endif
#endif
