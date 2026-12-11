#include "ar_map/uncertainty.h"
#include <algorithm>
#include <cmath>
namespace {
using M=ar_cov6;
bool finite(const M& c){for(double x:c.v)if(!std::isfinite(x))return false;return true;}
// Scale-normalized LDL^T for PSD validation, with numerical zero-pivot handling.
bool factor(const M& c,double (&l)[6][6],double (&d)[6],double& scale,bool strict){
 if(!finite(c))return false;
 scale=0;for(double x:c.v)scale=std::max(scale,std::abs(x));
 if(scale==0)return !strict;
 constexpr double tol=1e-12;
 for(int i=0;i<6;++i)for(int j=0;j<6;++j)
   if(std::abs(c.v[i*6+j]/scale-c.v[j*6+i]/scale)>tol)return false;
 for(int i=0;i<6;++i){
   l[i][i]=1;
   double p=c.v[i*6+i]/scale;
   for(int k=0;k<i;++k)p-=l[i][k]*l[i][k]*d[k];
   if(!std::isfinite(p)||p < -tol||(strict&&p<=tol))return false;
   d[i]=p>tol?p:0;
   for(int j=i+1;j<6;++j){
     double v=(c.v[j*6+i]/scale+c.v[i*6+j]/scale)*.5;
     for(int k=0;k<i;++k)v-=l[j][k]*l[i][k]*d[k];
     if(d[i]==0){if(std::abs(v)>tol)return false;l[j][i]=0;}
     else l[j][i]=v/d[i];
   }
 }
 return true;
}
bool psd(const M& c){double l[6][6]{},d[6]{},s{};return factor(c,l,d,s,false);}
void skew(ar_vec3 p,double (&s)[3][3]){
 s[0][0]=0;s[0][1]=-p.z;s[0][2]=p.y;
 s[1][0]=p.z;s[1][1]=0;s[1][2]=-p.x;
 s[2][0]=-p.y;s[2][1]=p.x;s[2][2]=0;
}
bool adj(const ar_pose& p,double (&a)[6][6]){
 ar_pose rotation=p;rotation.t={0,0,0};
 if(!std::isfinite(p.t.x)||!std::isfinite(p.t.y)||!std::isfinite(p.t.z))return false;
 double r[3][3]{},s[3][3]{};skew(p.t,s);
 for(int j=0;j<3;++j){
   ar_vec3 e{double(j==0),double(j==1),double(j==2)},v{};
   if(ar_apply(&rotation,&e,&v)!=AR_OK)return false;
   r[0][j]=v.x;r[1][j]=v.y;r[2][j]=v.z;
 }
 for(int i=0;i<3;++i)for(int j=0;j<3;++j){
   a[i][j]=a[i+3][j+3]=r[i][j];
   for(int k=0;k<3;++k)a[i][j+3]+=s[i][k]*r[k][j];
 }
 return true;
}
M propagate(const double (&a)[6][6],const M& c){
 M r{};double ac[6][6]{};
 for(int i=0;i<6;++i)for(int j=0;j<6;++j)for(int k=0;k<6;++k)ac[i][j]+=a[i][k]*c.v[k*6+j];
 for(int i=0;i<6;++i)for(int j=i;j<6;++j){
   double v=0;for(int k=0;k<6;++k)v+=ac[i][k]*a[j][k];
   r.v[i*6+j]=r.v[j*6+i]=v;
 }
 return r;
}
}
extern "C" {
ar_status ar_cov_validate(const ar_cov6* c){return c&&psd(*c)?AR_OK:AR_INVALID;}
ar_status ar_cov_transform(const ar_pose* p,const ar_cov6* c,ar_cov6* out){
 if(!p||!c||!out||!psd(*c))return AR_INVALID;
 double a[6][6]{};if(!adj(*p,a))return AR_INVALID;
 auto r=propagate(a,*c);if(!psd(r))return AR_RANGE;*out=r;return AR_OK;
}
ar_status ar_cov_compose_independent(const ar_pose* a,const ar_cov6* ca,const ar_cov6* cb,ar_cov6* out){
 if(!ca||!out||!psd(*ca))return AR_INVALID;
 M r{};auto status=ar_cov_transform(a,cb,&r);if(status!=AR_OK)return status;
 for(int i=0;i<36;++i)r.v[i]+=ca->v[i];
 if(!psd(r))return AR_RANGE;
 *out=r;return AR_OK;
}
ar_status ar_cov_point(const ar_vec3* p,const ar_cov6* c,ar_cov3* out){
 if(!p||!c||!out||!psd(*c)||!std::isfinite(p->x)||!std::isfinite(p->y)||!std::isfinite(p->z))return AR_INVALID;
 double s[3][3]{},j[3][6]{};skew(*p,s);
 for(int i=0;i<3;++i){j[i][i]=1;for(int k=0;k<3;++k)j[i][k+3]=-s[i][k];}
 ar_cov3 r{};
 for(int i=0;i<3;++i)for(int k=i;k<3;++k){
   double v=0;for(int m=0;m<6;++m)for(int n=0;n<6;++n)v+=j[i][m]*c->v[m*6+n]*j[k][n];
   if(!std::isfinite(v))return AR_RANGE;
   r.v[i*3+k]=r.v[k*3+i]=v;
 }
 *out=r;return AR_OK;
}
ar_status ar_cov_mahalanobis6(const ar_cov6* c,const double r[6],double* out){
 if(!c||!r||!out)return AR_INVALID;
 double l[6][6]{},d[6]{},s{};if(!factor(*c,l,d,s,true))return AR_INVALID;
 double y[6]{},v=0;
 for(int i=0;i<6;++i){
   if(!std::isfinite(r[i]))return AR_INVALID;
   y[i]=r[i]/std::sqrt(s);for(int k=0;k<i;++k)y[i]-=l[i][k]*y[k];
   double z=y[i]/std::sqrt(d[i]);v+=z*z;
 }
 if(!std::isfinite(v))return AR_RANGE;
 *out=v;return AR_OK;
}
}
