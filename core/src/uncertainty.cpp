#include "ar_map/uncertainty.h"
#include <algorithm>
#include <cmath>
#include <limits>
namespace {
using M=ar_cov6;
bool finite(const M& c){for(double x:c.v)if(!std::isfinite(x))return false;return true;}
// Symmetric Jacobi eigensolver, scaled before arithmetic. Fixed dimension,
// bounded iterations, no dependency or pivot-order sensitivity.
struct Spectrum{double v[6][6]{},lambda[6]{},scale{};int rank{};};
constexpr double rankTol=1e-12;
bool spectrum(const M& c,Spectrum& e){
 if(!finite(c))return false;
 for(double x:c.v)e.scale=std::max(e.scale,std::abs(x));
 for(int i=0;i<6;++i)e.v[i][i]=1;
 if(e.scale==0)return true;
 double a[6][6]{};
 for(int i=0;i<6;++i)for(int j=0;j<6;++j){
  const double x=c.v[i*6+j]/e.scale,y=c.v[j*6+i]/e.scale;
  if(std::abs(x-y)>rankTol)return false;
  a[i][j]=.5*(x+y);
 }
 bool converged=false;
 for(int iteration=0;iteration<512;++iteration){
  int p=0,q=1;double largest=0;
  for(int i=0;i<6;++i)for(int j=i+1;j<6;++j)if(std::abs(a[i][j])>largest){largest=std::abs(a[i][j]);p=i;q=j;}
  if(largest<=8*std::numeric_limits<double>::epsilon()){converged=true;break;}
  const double pp=a[p][p],qq=a[q][q],pq=a[p][q];
  const double angle=.5*std::atan2(2*pq,qq-pp),cs=std::cos(angle),sn=std::sin(angle);
  for(int i=0;i<6;++i)if(i!=p&&i!=q){
   const double x=a[i][p],y=a[i][q];
   a[i][p]=a[p][i]=cs*x-sn*y;a[i][q]=a[q][i]=sn*x+cs*y;
  }
  a[p][p]=cs*cs*pp-2*cs*sn*pq+sn*sn*qq;
  a[q][q]=sn*sn*pp+2*cs*sn*pq+cs*cs*qq;
  a[p][q]=a[q][p]=0;
  for(int i=0;i<6;++i){const double x=e.v[i][p],y=e.v[i][q];e.v[i][p]=cs*x-sn*y;e.v[i][q]=sn*x+cs*y;}
 }
 if(!converged)return false;
 for(int i=0;i<6;++i){
  if(!std::isfinite(a[i][i])||a[i][i]<-rankTol)return false;
  e.lambda[i]=a[i][i]>rankTol?a[i][i]:0;
  if(e.lambda[i]>0)++e.rank;
 }
 return true;
}
bool psd(const M& c){Spectrum e{};return spectrum(c,e);}
ar_status distance(const M& c,const double r[6],int rank,double nullTol,double& value){
 if(rank<1||rank>6||!std::isfinite(nullTol)||nullTol<0)return AR_INVALID;
 for(int i=0;i<6;++i)if(!std::isfinite(r[i]))return AR_INVALID;
 Spectrum e{};if(!spectrum(c,e)||e.rank!=rank)return AR_INVALID;
 double score=0,orthogonal=0;
 for(int i=0;i<6;++i){
  double projection=0;
  for(int j=0;j<6;++j)projection+=e.v[j][i]*r[j];
  if(!std::isfinite(projection))return AR_RANGE;
  if(e.lambda[i]==0){orthogonal=std::hypot(orthogonal,projection);continue;}
  const double z=(projection/std::sqrt(e.scale))/std::sqrt(e.lambda[i]);
  score+=z*z;
 }
 if(!std::isfinite(score)||!std::isfinite(orthogonal))return AR_RANGE;
 if(orthogonal>nullTol)return AR_INVALID;
 value=score;return AR_OK;
}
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
 double score{};const auto status=distance(*c,r,6,0,score);
 if(status==AR_OK)*out=score;
 return status;
}
ar_status ar_cov_mahalanobis_projected6(const ar_cov6* c,const double r[6],uint32_t expected_rank,double nullspace_tol,double* out){
 if(!c||!r||!out||expected_rank<1||expected_rank>6)return AR_INVALID;
 double score{};const auto status=distance(*c,r,static_cast<int>(expected_rank),nullspace_tol,score);
 if(status==AR_OK)*out=score;
 return status;
}
ar_status ar_cov_inverse(const ar_pose* pose,const ar_cov6* c,ar_cov6* out){
 if(!pose||!c||!out)return AR_INVALID;
 ar_pose inv{};const auto status=ar_inverse(pose,&inv);
 if(status!=AR_OK)return status;
 // Minus sign on inverse perturbation cancels in covariance.
 return ar_cov_transform(&inv,c,out);
}
ar_status ar_cov_convert_basis(ar_basis from,ar_basis to,const ar_cov6* c,ar_cov6* out){
 if(!c||!out||!psd(*c))return AR_INVALID;
 double b[3][3]{},a[6][6]{};
 for(int j=0;j<3;++j){
  ar_vec3 axis{double(j==0),double(j==1),double(j==2)},v{};
  if(ar_convert_point(from,to,&axis,&v)!=AR_OK)return AR_INVALID;
  b[0][j]=v.x;b[1][j]=v.y;b[2][j]=v.z;
 }
 const double determinant=b[0][0]*(b[1][1]*b[2][2]-b[1][2]*b[2][1])-b[0][1]*(b[1][0]*b[2][2]-b[1][2]*b[2][0])+b[0][2]*(b[1][0]*b[2][1]-b[1][1]*b[2][0]);
 for(int i=0;i<3;++i)for(int j=0;j<3;++j){a[i][j]=b[i][j];a[i+3][j+3]=determinant*b[i][j];}
 const auto result=propagate(a,*c);if(!psd(result))return AR_RANGE;
 *out=result;return AR_OK;
}
}
