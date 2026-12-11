#include "ar_map/spatial.h"
#include <cmath>
#include <numbers>
namespace {
bool finite(ar_vec3 v){return std::isfinite(v.x)&&std::isfinite(v.y)&&std::isfinite(v.z);}
bool valid(ar_quat q){double n=std::hypot(std::hypot(q.x,q.y),std::hypot(q.z,q.w));return std::isfinite(n)&&std::abs(n-1.)<=1e-6;}
bool valid(ar_pose p){return finite(p.t)&&valid(p.q);}
ar_vec3 add(ar_vec3 a,ar_vec3 b){return {a.x+b.x,a.y+b.y,a.z+b.z};}
ar_vec3 scale(ar_vec3 a,double k){return {a.x*k,a.y*k,a.z*k};}
ar_vec3 cross(ar_vec3 a,ar_vec3 b){return {a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
ar_quat norm(ar_quat q){double n=std::hypot(std::hypot(q.x,q.y),std::hypot(q.z,q.w));return {q.x/n,q.y/n,q.z/n,q.w/n};}
ar_quat mul(ar_quat a,ar_quat b){return {a.w*b.x+a.x*b.w+a.y*b.z-a.z*b.y,a.w*b.y-a.x*b.z+a.y*b.w+a.z*b.x,a.w*b.z+a.x*b.y-a.y*b.x+a.z*b.w,a.w*b.w-a.x*b.x-a.y*b.y-a.z*b.z};}
ar_vec3 rotate(ar_quat q,ar_vec3 v){q=norm(q);ar_vec3 u{q.x,q.y,q.z};auto c=cross(u,v);return add(v,add(scale(c,2*q.w),scale(cross(u,c),2)));}
bool basis(ar_basis b){return b==AR_LOCAL||b==AR_ENU||b==AR_UNITY;}
ar_vec3 to_local(ar_basis b,ar_vec3 v){if(b==AR_ENU)return {v.x,v.z,-v.y};if(b==AR_UNITY)return {v.x,v.y,-v.z};return v;}
ar_vec3 from_local(ar_basis b,ar_vec3 v){if(b==AR_ENU)return {v.x,-v.z,v.y};if(b==AR_UNITY)return {v.x,v.y,-v.z};return v;}
double handed(ar_basis b){return b==AR_UNITY?-1.:1.;}
ar_vec3 convert(ar_basis a,ar_basis b,ar_vec3 v){return from_local(b,to_local(a,v));}
bool geo(double lat,double lon,double h){return std::isfinite(lat)&&std::isfinite(lon)&&std::isfinite(h)&&std::abs(lat)<=90&&std::abs(lon)<=180;}
constexpr double rad=std::numbers::pi/180.;
}
extern "C" {
uint32_t ar_abi_version(void){return 1;}
ar_status ar_apply(const ar_pose* p,const ar_vec3* v,ar_vec3* out){
 if(!p||!v||!out||!valid(*p)||!finite(*v))return AR_INVALID;
 auto r=add(rotate(p->q,*v),p->t);if(!finite(r))return AR_RANGE;*out=r;return AR_OK;
}
ar_status ar_compose(const ar_pose* a,const ar_pose* b,ar_pose* out){
 if(!a||!b||!out||!valid(*a)||!valid(*b))return AR_INVALID;
 ar_pose r{add(rotate(a->q,b->t),a->t),norm(mul(norm(a->q),norm(b->q)))};
 if(!valid(r))return AR_RANGE;
 *out=r;return AR_OK;
}
ar_status ar_inverse(const ar_pose* p,ar_pose* out){
 if(!p||!out||!valid(*p))return AR_INVALID;
 auto q=norm(p->q);q={-q.x,-q.y,-q.z,q.w};ar_pose r{scale(rotate(q,p->t),-1),q};
 if(!valid(r))return AR_RANGE;
 *out=r;return AR_OK;
}
ar_status ar_convert_point(ar_basis a,ar_basis b,const ar_vec3* v,ar_vec3* out){
 if(!v||!out||!basis(a)||!basis(b)||!finite(*v))return AR_INVALID;
 *out=convert(a,b,*v);return AR_OK;
}
ar_status ar_convert_pose(ar_basis a,ar_basis b,const ar_pose* p,ar_pose* out){
 if(!p||!out||!basis(a)||!basis(b)||!valid(*p))return AR_INVALID;
 auto q=norm(p->q);auto v=scale(convert(a,b,{q.x,q.y,q.z}),handed(a)*handed(b));
 *out={convert(a,b,p->t),{v.x,v.y,v.z,q.w}};return AR_OK;
}
ar_status ar_lla_to_ecef(double lat,double lon,double h,ar_vec3* out){
 if(!out||!geo(lat,lon,h))return AR_INVALID;
 constexpr double a=6378137.,f=1./298.257223563,e2=f*(2-f);
 double s=std::sin(lat*rad),c=std::cos(lat*rad),l=lon*rad,N=a/std::sqrt(1-e2*s*s);
 ar_vec3 r{(N+h)*c*std::cos(l),(N+h)*c*std::sin(l),(N*(1-e2)+h)*s};
 if(!finite(r))return AR_RANGE;
 *out=r;return AR_OK;
}
ar_status ar_ecef_to_enu(double lat,double lon,double h,const ar_vec3* p,ar_vec3* out){
 if(!p||!out||!finite(*p))return AR_INVALID;
 ar_vec3 o{};auto status=ar_lla_to_ecef(lat,lon,h,&o);if(status!=AR_OK)return status;
 auto d=add(*p,scale(o,-1));double s=std::sin(lat*rad),c=std::cos(lat*rad),sl=std::sin(lon*rad),cl=std::cos(lon*rad);
 ar_vec3 r{-sl*d.x+cl*d.y,-s*cl*d.x-s*sl*d.y+c*d.z,c*cl*d.x+c*sl*d.y+s*d.z};
 if(!finite(r))return AR_RANGE;
 *out=r;return AR_OK;
}
}
